import { ProviderHttpError } from '../core/errors';
import { parseSse } from '../core/sse';
import { reservationOf } from '../net/apiFetch';
import { settle, type ApiClientDeps } from './openaiApiClient';
import {
  ApiKeyMissingError,
  type ApiChatRequest,
  type ApiModelInfo,
  type ApiStreamEvent,
  type ApiToolCall,
  type ApiTurn,
  type ApiUsage,
  type ModelClient,
} from './types';
import { readJsonBody, send, toProviderError } from './httpCommon';

export const GEMINI_API_HOST = 'generativelanguage.googleapis.com';
export const GEMINI_API_ORIGIN = 'https://generativelanguage.googleapis.com';

export function classifyGeminiApi(method: string, path: string): 'catalog' | 'inference' | 'deny' {
  if (method === 'GET' && path === '/v1beta/models') return 'catalog';
  if (method === 'POST' && path === '/v1/interactions') return 'inference';
  return 'deny';
}

interface GmError {
  code?: string | number;
  message?: string;
}

const LIMIT_CODES = new Set(['payment_required', 'quota_exceeded']);

function normalize(status: number | undefined, err: GmError | undefined) {
  const code = typeof err?.code === 'string' ? err.code : undefined;
  const limitHit = (code !== undefined && LIMIT_CODES.has(code)) || status === 402;
  return toProviderError(
    {
      ...(status !== undefined ? { status } : {}),
      ...(code ? { code } : {}),
      ...(err?.message ? { message: err.message } : {}),
    },
    limitHit,
  );
}

type Step = Record<string, unknown>;

function toInput(turns: ApiTurn[]): Step[] {
  const out: Step[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      const content: Step[] = [{ type: 'text', text: t.text }];
      if (t.imagePngBase64) content.push({ type: 'image', data: t.imagePngBase64, mime_type: 'image/png' });
      out.push({ type: 'user_input', content });
    } else if (t.role === 'assistant') {
      // store:false 에서는 1턴의 모든 모델 단계(thought, function_call, signature 포함)를 받은 그대로 돌려보낸다.
      if (Array.isArray(t.providerState)) out.push(...(t.providerState as Step[]));
    } else {
      out.push({ type: 'function_result', name: t.name, call_id: t.callId, result: [{ type: 'text', text: t.output }] });
    }
  }
  return out;
}

export function buildGeminiRequest(req: ApiChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    input: toInput(req.turns),
    stream: true,
    store: false,
    generation_config: {
      max_output_tokens: req.maxOutputTokens,
      // Flash-Lite 계열은 minimal 이 가장 낮은 추론 수준이다(완전히 끌 수는 없음).
      ...(req.model.endsWith('flash-lite') ? { thinking_level: 'minimal' } : {}),
    },
  };
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
  }
  return body;
}

/** 과금 출력 = total_output_tokens + total_thought_tokens */
function usageOf(u: unknown): ApiUsage | undefined {
  if (typeof u !== 'object' || u === null) return undefined;
  const x = u as Record<string, unknown>;
  if (typeof x.total_input_tokens !== 'number' || typeof x.total_output_tokens !== 'number') return undefined;
  const thought = typeof x.total_thought_tokens === 'number' ? x.total_thought_tokens : 0;
  const cached = typeof x.total_cached_tokens === 'number' ? x.total_cached_tokens : undefined;
  return {
    inputTokens: x.total_input_tokens,
    outputTokens: x.total_output_tokens + thought,
    ...(cached !== undefined ? { cachedInputTokens: cached } : {}),
  };
}

export class GeminiApiClient implements ModelClient {
  private readonly origin: string;

  constructor(private readonly d: ApiClientDeps) {
    this.origin = d.baseUrl ?? GEMINI_API_ORIGIN;
  }

  private async headers(): Promise<Record<string, string>> {
    const key = await this.d.loadKey();
    if (!key) throw new ProviderHttpError({ code: 'api_key_missing', message: new ApiKeyMissingError().message, recovery: 'CHECK_CONFIGURATION', fallbackAllowed: false });
    return { 'x-goog-api-key': key };
  }

  async listModels(): Promise<ApiModelInfo[]> {
    const res = await send(this.d.fetch, `${this.origin}/v1beta/models?pageSize=1000`, { headers: { ...(await this.headers()), accept: 'application/json' } });
    const body = await readJsonBody(res);
    if (!res.ok) throw new ProviderHttpError(normalize(res.status, (body as { error?: GmError } | undefined)?.error));
    const models = (body as { models?: Array<{ name?: unknown; displayName?: unknown }> } | undefined)?.models ?? [];
    return models
      .filter((m) => typeof m.name === 'string')
      .map((m) => {
        const id = (m.name as string).replace(/^models\//, '');
        return { id, displayName: typeof m.displayName === 'string' ? m.displayName : id };
      });
  }

  async *stream(req: ApiChatRequest): AsyncGenerator<ApiStreamEvent> {
    const res = await send(this.d.fetch, `${this.origin}/v1/interactions`, {
      method: 'POST',
      headers: { ...(await this.headers()), 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(buildGeminiRequest(req)),
    });
    const reservation = reservationOf(res);
    let usage: ApiUsage | undefined;
    try {
      if (!res.ok || !res.body) {
        const body = await readJsonBody(res);
        throw new ProviderHttpError(normalize(res.status, (body as { error?: GmError } | undefined)?.error));
      }
      let text = '';
      const steps = new Map<number, Step>();
      const argBuf = new Map<number, string>();
      const toolCalls: ApiToolCall[] = [];
      let status: string | undefined;
      for await (const msg of parseSse(res.body)) {
        if (msg.data === '[DONE]') break;
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(msg.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = String(ev.event_type ?? msg.event ?? '');
        const index = typeof ev.index === 'number' ? ev.index : -1;
        if (type === 'step.start') {
          steps.set(index, { ...((ev.step as Step | undefined) ?? {}) });
        } else if (type === 'step.delta') {
          const delta = ev.delta as Step | undefined;
          const step = steps.get(index);
          if (!delta || !step) continue;
          if (delta.type === 'text' && typeof delta.text === 'string') {
            const content = Array.isArray(step.content) ? (step.content as Step[]) : [];
            const last = content.at(-1);
            if (last?.type === 'text') last.text = `${String(last.text ?? '')}${delta.text}`;
            else content.push({ type: 'text', text: delta.text });
            step.content = content;
            text += delta.text;
            yield { type: 'delta', text: delta.text };
          } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
            argBuf.set(index, `${argBuf.get(index) ?? ''}${delta.arguments}`);
          } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
            step.signature = delta.signature;
          } else if (delta.type === 'thought_summary' && delta.content !== undefined) {
            const summary = Array.isArray(step.summary) ? (step.summary as unknown[]) : [];
            summary.push(delta.content);
            step.summary = summary;
          }
        } else if (type === 'step.stop') {
          const step = steps.get(index);
          if (step?.type === 'function_call') {
            const buffered = argBuf.get(index);
            const args = buffered !== undefined ? buffered : JSON.stringify(step.arguments ?? {});
            step.arguments = safeJson(args);
            const callId = String(step.id ?? step.call_id ?? '');
            const call = { callId, name: String(step.name ?? ''), arguments: args };
            toolCalls.push(call);
            yield { type: 'tool_call', call };
          }
        } else if (type === 'interaction.completed') {
          const interaction = ev.interaction as { status?: unknown; usage?: unknown } | undefined;
          usage = usageOf(interaction?.usage);
          status = typeof interaction?.status === 'string' ? interaction.status : undefined;
          break;
        } else if (type === 'error') {
          yield { type: 'failed', error: normalize(undefined, ev.error as GmError | undefined) };
          return;
        }
      }
      if (status === undefined) {
        yield { type: 'incomplete', reason: 'stream_ended_without_completed', ...(usage ? { usage } : {}) };
        return;
      }
      if (status !== 'completed' && status !== 'requires_action') {
        yield { type: 'incomplete', reason: status, ...(usage ? { usage } : {}) };
        return;
      }
      const ordered = [...steps.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
      yield { type: 'completed', text, toolCalls, providerState: ordered, ...(usage ? { usage } : {}) };
    } finally {
      await settle(this.d.budget, reservation, req.model, usage);
    }
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
