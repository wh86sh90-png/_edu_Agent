import { ProviderHttpError } from '../core/errors';
import { parseSse } from '../core/sse';
import type { FetchLike } from '../net/http';
import type { ApiBudget } from '../net/apiBudget';
import { reservationOf } from '../net/apiFetch';
import { costMicroUsd, priceFor } from './pricing';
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

export const OPENAI_API_HOST = 'api.openai.com';
export const OPENAI_API_BASE = 'https://api.openai.com/v1';

export function classifyOpenAiApi(method: string, path: string): 'catalog' | 'inference' | 'deny' {
  if (method === 'GET' && path === '/v1/models') return 'catalog';
  if (method === 'POST' && path === '/v1/responses') return 'inference';
  return 'deny';
}

const LIMIT_CODES = new Set([
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
]);

interface OaError {
  code?: string;
  type?: string;
  param?: string;
  message?: string;
}

function normalize(status: number | undefined, err: OaError | undefined, requestId: string | undefined) {
  const code = err?.code ?? err?.type;
  const limitHit = (code !== undefined && LIMIT_CODES.has(code)) || status === 402;
  return toProviderError(
    {
      ...(status !== undefined ? { status } : {}),
      ...(code ? { code } : {}),
      ...(err?.param ? { param: err.param } : {}),
      ...(err?.message ? { message: err.message } : {}),
      ...(requestId ? { requestId } : {}),
    },
    limitHit,
  );
}

function toInput(turns: ApiTurn[]): unknown[] {
  const out: unknown[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      out.push(
        t.imagePngBase64
          ? {
              role: 'user',
              content: [
                { type: 'input_text', text: t.text },
                { type: 'input_image', image_url: `data:image/png;base64,${t.imagePngBase64}` },
              ],
            }
          : { role: 'user', content: t.text },
      );
    } else if (t.role === 'assistant') {
      if (Array.isArray(t.providerState)) out.push(...(t.providerState as unknown[]));
      else if (t.text) out.push({ role: 'assistant', content: t.text });
    } else {
      out.push({ type: 'function_call_output', call_id: t.callId, output: t.output });
    }
  }
  return out;
}

export function buildOpenAiApiRequest(req: ApiChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    input: toInput(req.turns),
    stream: true,
    store: false,
    max_output_tokens: req.maxOutputTokens,
  };
  // gpt-6-luna 는 reasoning.effort "none" 을 지원한다(문서 확인일 2026-12-26). 다른 모델은 기본값을 쓴다.
  if (req.model === 'gpt-6-luna') body.reasoning = { effort: 'none' };
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false }));
    body.parallel_tool_calls = false;
  }
  return body;
}

function usageOf(u: unknown): ApiUsage | undefined {
  if (typeof u !== 'object' || u === null) return undefined;
  const x = u as { input_tokens?: unknown; output_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown } };
  if (typeof x.input_tokens !== 'number' || typeof x.output_tokens !== 'number') return undefined;
  const cached = x.input_tokens_details?.cached_tokens;
  return { inputTokens: x.input_tokens, outputTokens: x.output_tokens, ...(typeof cached === 'number' ? { cachedInputTokens: cached } : {}) };
}

export interface ApiClientDeps {
  fetch: FetchLike;
  loadKey: () => Promise<string | null>;
  budget: ApiBudget;
  baseUrl?: string;
}

/** OpenAI 공식 Responses API 클라이언트(직접 HTTP, 자동 재시도 없음). */
export class OpenAiApiClient implements ModelClient {
  private readonly base: string;

  constructor(private readonly d: ApiClientDeps) {
    this.base = d.baseUrl ?? OPENAI_API_BASE;
  }

  private async headers(): Promise<Record<string, string>> {
    const key = await this.d.loadKey();
    if (!key) throw new ProviderHttpError({ code: 'api_key_missing', message: new ApiKeyMissingError().message, recovery: 'CHECK_CONFIGURATION', fallbackAllowed: false });
    return { authorization: `Bearer ${key}` };
  }

  async listModels(): Promise<ApiModelInfo[]> {
    const res = await send(this.d.fetch, `${this.base}/models`, { headers: { ...(await this.headers()), accept: 'application/json' } });
    const requestId = res.headers.get('x-request-id') ?? undefined;
    const body = await readJsonBody(res);
    if (!res.ok) {
      throw new ProviderHttpError(normalize(res.status, (body as { error?: OaError } | undefined)?.error, requestId));
    }
    const data = (body as { data?: Array<{ id?: unknown }> } | undefined)?.data ?? [];
    return data.filter((m) => typeof m.id === 'string').map((m) => ({ id: m.id as string, displayName: m.id as string }));
  }

  async *stream(req: ApiChatRequest): AsyncGenerator<ApiStreamEvent> {
    const res = await send(this.d.fetch, `${this.base}/responses`, {
      method: 'POST',
      headers: { ...(await this.headers()), 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(buildOpenAiApiRequest(req)),
      ...(req.signal ? { signal: req.signal } : {}),
    });
    const requestId = res.headers.get('x-request-id') ?? undefined;
    const reservation = reservationOf(res);
    let usage: ApiUsage | undefined;
    try {
      if (!res.ok || !res.body) {
        const body = await readJsonBody(res);
        throw new ProviderHttpError(normalize(res.status, (body as { error?: OaError } | undefined)?.error, requestId));
      }
      let text = '';
      const toolCalls: ApiToolCall[] = [];
      for await (const msg of parseSse(res.body)) {
        if (msg.data === '[DONE]') break;
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(msg.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = String(ev.type ?? msg.event ?? '');
        if (type === 'response.output_text.delta' && typeof ev.delta === 'string') {
          text += ev.delta;
          yield { type: 'delta', text: ev.delta };
        } else if (type === 'response.output_item.done') {
          const item = ev.item as { type?: string; call_id?: string; name?: string; arguments?: string } | undefined;
          if (item?.type === 'function_call' && item.call_id && item.name) {
            const call = { callId: item.call_id, name: item.name, arguments: item.arguments ?? '{}' };
            toolCalls.push(call);
            yield { type: 'tool_call', call };
          }
        } else if (type === 'response.completed') {
          const r = ev.response as { output?: unknown; usage?: unknown } | undefined;
          usage = usageOf(r?.usage);
          yield {
            type: 'completed',
            text,
            toolCalls,
            providerState: Array.isArray(r?.output) ? r.output : undefined,
            ...(usage ? { usage } : {}),
            ...(requestId ? { requestId } : {}),
          };
          return;
        } else if (type === 'response.failed' || type === 'response.incomplete') {
          const r = ev.response as { error?: OaError; incomplete_details?: { reason?: string }; usage?: unknown } | undefined;
          usage = usageOf(r?.usage);
          if (type === 'response.failed') yield { type: 'failed', error: normalize(undefined, r?.error, requestId) };
          else yield { type: 'incomplete', reason: r?.incomplete_details?.reason ?? 'unknown', ...(usage ? { usage } : {}) };
          return;
        } else if (type === 'error') {
          yield { type: 'failed', error: normalize(undefined, ev as OaError, requestId) };
          return;
        }
      }
      yield { type: 'incomplete', reason: 'stream_ended_without_completed' };
    } finally {
      await settle(this.d.budget, reservation, req.model, usage);
    }
  }
}

/** 사용량을 알면 실제 비용으로 정산하고, 모르면 예약 비용을 그대로 둔다. */
export async function settle(budget: ApiBudget, reservation: string | undefined, model: string, usage: ApiUsage | undefined): Promise<void> {
  if (!reservation || !usage) return;
  const price = priceFor(model);
  if (!price) return;
  const cached = usage.cachedInputTokens ?? 0;
  const micro = costMicroUsd(price, Math.max(0, usage.inputTokens - cached), usage.outputTokens, false) + Math.ceil(cached * price.input);
  await budget.settle(reservation, micro, usage).catch(() => undefined);
}
