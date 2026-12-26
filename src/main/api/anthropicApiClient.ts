import { ProviderHttpError } from '../core/errors';
import { parseSse } from '../core/sse';
import { reservationOf } from '../net/apiFetch';
import { settle } from './openaiApiClient';
import type { ApiClientDeps } from './openaiApiClient';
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

export const ANTHROPIC_API_HOST = 'api.anthropic.com';
export const ANTHROPIC_API_BASE = 'https://api.anthropic.com/v1';
/** 문서 확인일 2026-12-26 기준 최신 버전. 이 버전에서는 temperature/top_p/top_k 를 보내지 않는다. */
export const ANTHROPIC_VERSION = '2026-10-21';

export function classifyAnthropicApi(method: string, path: string): 'catalog' | 'inference' | 'deny' {
  if (method === 'GET' && path === '/v1/models') return 'catalog';
  if (method === 'POST' && path === '/v1/messages') return 'inference';
  return 'deny';
}

interface AnError {
  type?: string;
  message?: string;
  details?: { error_code?: string };
}

function normalize(status: number | undefined, err: AnError | undefined, requestId: string | undefined) {
  const code = err?.details?.error_code ?? err?.type;
  // 사용자가 정한 지출 한도는 400 invalid_request_error 와 메시지로 온다. 등급 상한은 details.error_code 로 온다.
  const limitHit =
    status === 402 ||
    code === 'billing_error' ||
    code === 'enforced_spend_limit_reached' ||
    (status === 400 && typeof err?.message === 'string' && /usage limits/i.test(err.message));
  return toProviderError(
    {
      ...(status !== undefined ? { status } : {}),
      ...(code ? { code } : {}),
      ...(err?.message ? { message: err.message } : {}),
      ...(requestId ? { requestId } : {}),
    },
    limitHit,
  );
}

type Block = Record<string, unknown>;

function toMessages(turns: ApiTurn[]): Array<{ role: 'user' | 'assistant'; content: Block[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: Block[] }> = [];
  const pushUser = (block: Block) => {
    const last = out.at(-1);
    if (last?.role === 'user') last.content.push(block);
    else out.push({ role: 'user', content: [block] });
  };
  for (const t of turns) {
    if (t.role === 'user') {
      if (t.imagePngBase64) {
        // 문서 예시 순서: 이미지 블록을 텍스트보다 앞에 둔다.
        pushUser({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: t.imagePngBase64 } });
      }
      pushUser({ type: 'text', text: t.text });
    } else if (t.role === 'assistant') {
      const content = Array.isArray(t.providerState)
        ? (t.providerState as Block[])
        : [
            ...(t.text ? [{ type: 'text', text: t.text }] : []),
            ...t.toolCalls.map((c) => ({ type: 'tool_use', id: c.callId, name: c.name, input: safeJson(c.arguments) })),
          ];
      out.push({ role: 'assistant', content });
    } else {
      // tool_result 는 user 메시지 content 의 맨 앞에 와야 한다.
      const last = out.at(-1);
      const block = { type: 'tool_result', tool_use_id: t.callId, content: t.output };
      if (last?.role === 'user' && last.content.every((b) => b.type === 'tool_result')) last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    }
  }
  return out;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

export function buildAnthropicRequest(req: ApiChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxOutputTokens,
    messages: toMessages(req.turns),
    stream: true,
  };
  // Haiku 5.5 는 effort high 이하에서 thinking 을 끌 수 있다. 다른 모델은 기본값을 쓴다.
  if (req.model === 'claude-haiku-5-5') body.thinking = { type: 'disabled' };
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    body.tool_choice = { type: 'auto', disable_parallel_tool_use: true };
  }
  return body;
}

/** Claude 입력 합계 = input_tokens + cache_creation_input_tokens + cache_read_input_tokens */
function usageOf(u: unknown, prev?: ApiUsage): ApiUsage | undefined {
  if (typeof u !== 'object' || u === null) return prev;
  const x = u as Record<string, unknown>;
  if (typeof x.input_tokens !== 'number' && typeof x.output_tokens !== 'number') return prev;
  const n = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback);
  const hasInput = typeof x.input_tokens === 'number';
  const input = hasInput
    ? n(x.input_tokens) + n(x.cache_creation_input_tokens) + n(x.cache_read_input_tokens)
    : (prev?.inputTokens ?? 0);
  const output = typeof x.output_tokens === 'number' ? x.output_tokens : (prev?.outputTokens ?? 0);
  const cached = hasInput ? n(x.cache_read_input_tokens) : prev?.cachedInputTokens;
  return { inputTokens: input, outputTokens: output, ...(cached !== undefined ? { cachedInputTokens: cached } : {}) };
}

export class AnthropicApiClient implements ModelClient {
  private readonly base: string;

  constructor(private readonly d: ApiClientDeps) {
    this.base = d.baseUrl ?? ANTHROPIC_API_BASE;
  }

  private async headers(): Promise<Record<string, string>> {
    const key = await this.d.loadKey();
    if (!key) throw new ProviderHttpError({ code: 'api_key_missing', message: new ApiKeyMissingError().message, recovery: 'CHECK_CONFIGURATION', fallbackAllowed: false });
    // 문서상 기본 인증은 Authorization: Bearer 이고 x-api-key 는 구형 대체 수단이다.
    return { authorization: `Bearer ${key}`, 'anthropic-version': ANTHROPIC_VERSION };
  }

  async listModels(): Promise<ApiModelInfo[]> {
    const res = await send(this.d.fetch, `${this.base}/models?limit=1000`, { headers: { ...(await this.headers()), accept: 'application/json' } });
    const requestId = res.headers.get('request-id') ?? undefined;
    const body = await readJsonBody(res);
    if (!res.ok) throw new ProviderHttpError(normalize(res.status, (body as { error?: AnError } | undefined)?.error, requestId));
    const data = (body as { data?: Array<{ id?: unknown; display_name?: unknown }> } | undefined)?.data ?? [];
    return data
      .filter((m) => typeof m.id === 'string')
      .map((m) => ({ id: m.id as string, displayName: typeof m.display_name === 'string' ? m.display_name : (m.id as string) }));
  }

  async *stream(req: ApiChatRequest): AsyncGenerator<ApiStreamEvent> {
    const res = await send(this.d.fetch, `${this.base}/messages`, {
      method: 'POST',
      headers: { ...(await this.headers()), 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(buildAnthropicRequest(req)),
    });
    const requestId = res.headers.get('request-id') ?? undefined;
    const reservation = reservationOf(res);
    let usage: ApiUsage | undefined;
    try {
      if (!res.ok || !res.body) {
        const body = await readJsonBody(res);
        throw new ProviderHttpError(normalize(res.status, (body as { error?: AnError } | undefined)?.error, requestId));
      }
      let text = '';
      const blocks: Block[] = [];
      const partialJson = new Map<number, string>();
      const toolCalls: ApiToolCall[] = [];
      let stopReason: string | undefined;
      let stopped = false;
      for await (const msg of parseSse(res.body)) {
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(msg.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = String(ev.type ?? msg.event ?? '');
        const index = typeof ev.index === 'number' ? ev.index : -1;
        if (type === 'message_start') {
          usage = usageOf((ev.message as { usage?: unknown } | undefined)?.usage, usage);
        } else if (type === 'content_block_start') {
          blocks[index] = { ...((ev.content_block as Block | undefined) ?? {}) };
          if (blocks[index]?.type === 'tool_use') partialJson.set(index, '');
        } else if (type === 'content_block_delta') {
          const delta = ev.delta as { type?: string; text?: string; partial_json?: string; thinking?: string; signature?: string } | undefined;
          const block = blocks[index];
          if (!delta || !block) continue;
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            block.text = `${typeof block.text === 'string' ? block.text : ''}${delta.text}`;
            text += delta.text;
            yield { type: 'delta', text: delta.text };
          } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            partialJson.set(index, `${partialJson.get(index) ?? ''}${delta.partial_json}`);
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            block.thinking = `${typeof block.thinking === 'string' ? block.thinking : ''}${delta.thinking}`;
          } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
            block.signature = delta.signature;
          }
        } else if (type === 'content_block_stop') {
          const block = blocks[index];
          if (block?.type === 'tool_use') {
            const args = partialJson.get(index) || '{}';
            block.input = safeJson(args);
            const call = { callId: String(block.id ?? ''), name: String(block.name ?? ''), arguments: args };
            toolCalls.push(call);
            yield { type: 'tool_call', call };
          }
        } else if (type === 'message_delta') {
          // message_delta 의 usage 는 누적값이다. 더하지 않고 마지막 값을 쓴다.
          usage = usageOf(ev.usage, usage);
          const sr = (ev.delta as { stop_reason?: unknown } | undefined)?.stop_reason;
          if (typeof sr === 'string') stopReason = sr;
        } else if (type === 'message_stop') {
          stopped = true;
          break;
        } else if (type === 'error') {
          yield { type: 'failed', error: normalize(undefined, ev.error as AnError | undefined, requestId) };
          return;
        }
      }
      if (!stopped) {
        yield { type: 'incomplete', reason: 'stream_ended_without_message_stop', ...(usage ? { usage } : {}) };
        return;
      }
      if (stopReason === 'max_tokens') {
        yield { type: 'incomplete', reason: 'max_tokens', ...(usage ? { usage } : {}) };
        return;
      }
      yield {
        type: 'completed',
        text,
        toolCalls,
        providerState: blocks.filter(Boolean),
        ...(usage ? { usage } : {}),
        ...(requestId ? { requestId } : {}),
      };
    } finally {
      await settle(this.d.budget, reservation, req.model, usage);
    }
  }
}
