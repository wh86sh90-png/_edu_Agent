import type { FetchLike } from '../../net/http';
import type { ModelInfo, ProviderError, StreamEvent, StreamRequest } from '../types';
import type { OpenAIEndpoints } from './config';
import { normalizeOpenAIError } from './errors';
import { buildResponsesRequest, type ToolVariant } from './responsesRequest';
import { parseSse } from './sse';

export class ProviderHttpError extends Error {
  constructor(readonly normalized: ProviderError) {
    super(normalized.message);
    this.name = 'ProviderHttpError';
  }
}

async function readErrorBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function listModels(fetchFn: FetchLike, endpoints: OpenAIEndpoints, accessToken: string): Promise<ModelInfo[]> {
  const res = await fetchFn(`${endpoints.apiBase}/models`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });
  const requestId = res.headers.get('x-request-id') ?? undefined;
  if (!res.ok) {
    const body = await readErrorBody(res);
    throw new ProviderHttpError(normalizeOpenAIError({ status: res.status, body, ...(requestId ? { requestId } : {}) }));
  }
  const json = (await res.json()) as { models?: Array<{ slug?: string; display_name?: string; visibility?: string }> };
  return (json.models ?? [])
    .filter((m) => m.visibility === 'list' && typeof m.slug === 'string')
    .map((m) => ({ slug: m.slug as string, displayName: m.display_name ?? (m.slug as string) }));
}

export interface StreamOptions {
  toolVariant?: ToolVariant;
}

/**
 * Responses API 스트리밍. 성공은 response.completed 수신 시에만 'completed' 로 전달한다.
 * 스트림이 completed 없이 끝나면 'incomplete' 로 전달한다(성공 처리 금지).
 */
export async function* streamResponse(
  fetchFn: FetchLike,
  endpoints: OpenAIEndpoints,
  accessToken: string,
  req: StreamRequest,
  opts: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const body = buildResponsesRequest({
    model: req.model,
    input: req.input,
    ...(req.instructions ? { instructions: req.instructions } : {}),
    ...(req.tools ? { tools: req.tools } : {}),
    ...(opts.toolVariant ? { toolVariant: opts.toolVariant } : {}),
  });
  const res = await fetchFn(`${endpoints.apiBase}/responses`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    ...(req.signal ? { signal: req.signal } : {}),
  });
  const requestId = res.headers.get('x-request-id') ?? undefined;
  if (!res.ok || !res.body) {
    const errBody = await readErrorBody(res);
    throw new ProviderHttpError(
      normalizeOpenAIError({ status: res.status, body: errBody, ...(requestId ? { requestId } : {}) }),
    );
  }

  let text = '';
  let terminal = false;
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
        yield { type: 'tool_call', callId: item.call_id, name: item.name, arguments: item.arguments ?? '{}' };
      }
    } else if (type === 'response.completed') {
      terminal = true;
      yield { type: 'completed', text, ...(requestId ? { requestId } : {}) };
      return;
    } else if (type === 'response.failed') {
      terminal = true;
      const err = (ev.response as { error?: { code?: string; param?: string; message?: string } } | undefined)?.error;
      const n = normalizeOpenAIError({ ...(err ? { errorObject: err } : {}), ...(requestId ? { requestId } : {}) });
      yield {
        type: 'failed',
        code: n.code ?? 'unknown_error',
        message: n.message,
        ...(n.param ? { param: n.param } : {}),
        ...(n.detail ? { detail: n.detail } : {}),
        ...(requestId ? { requestId } : {}),
      };
      return;
    } else if (type === 'response.incomplete') {
      terminal = true;
      const reason = (ev.response as { incomplete_details?: { reason?: string } } | undefined)?.incomplete_details?.reason;
      yield { type: 'incomplete', reason: reason ?? 'unknown' };
      return;
    } else if (type === 'error') {
      terminal = true;
      const n = normalizeOpenAIError({ errorObject: ev as { code?: string; param?: string; message?: string }, ...(requestId ? { requestId } : {}) });
      yield {
        type: 'failed',
        code: n.code ?? 'stream_error',
        message: '스트림 오류 이벤트',
        ...(n.param ? { param: n.param } : {}),
        ...(n.detail ? { detail: n.detail } : {}),
        ...(requestId ? { requestId } : {}),
      };
      return;
    }
  }
  if (!terminal) yield { type: 'incomplete', reason: 'stream_ended_without_completed' };
}
