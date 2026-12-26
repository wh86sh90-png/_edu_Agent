import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * OpenAI / Claude / Gemini 공식 API 형식을 흉내내는 로컬 모의 서버.
 * 통과 결과는 MOCK 증거이며 실서버 동작의 증거가 아니다. 키 값은 저장하지 않고 일치 여부만 기록한다.
 */
export type ApiScenario =
  | 'text'
  | 'long'
  | 'image'
  | 'tools'
  | 'tools_always'
  | 'no_terminal'
  | 'stream_error'
  | 'no_usage'
  | { status: number; body: unknown };

export type Vendor = 'openai' | 'anthropic' | 'gemini';

const sse = (res: ServerResponse, events: Array<{ event?: string; data: unknown }>, chunk = 7) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const text = events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
  for (let i = 0; i < text.length; i += chunk) res.write(text.slice(i, i + chunk));
  res.end();
};

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const c of req) raw += c;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export class MockApiServer {
  private server!: Server;
  baseUrl = '';
  scenario: ApiScenario = 'text';
  expectedKey = 'mock-key-000000000000000000';
  readonly requests: Array<{ method: string; path: string; body: Record<string, unknown>; keyOk: boolean; headers: Record<string, string> }> = [];

  constructor(readonly vendor: Vendor) {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res).catch(() => json(res, 500, { error: 'mock' })));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  inferenceCount(): number {
    return this.requests.filter((r) => r.method === 'POST').length;
  }

  private keyOf(req: IncomingMessage): string {
    if (this.vendor === 'gemini') return String(req.headers['x-goog-api-key'] ?? '');
    return String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  }

  private unauthorized(res: ServerResponse): void {
    if (this.vendor === 'openai') json(res, 401, { error: { code: 'invalid_api_key', message: 'bad key', type: 'invalid_request_error' } }, { 'x-request-id': 'req_mock' });
    else if (this.vendor === 'anthropic') json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' }, request_id: 'req_mock' }, { 'request-id': 'req_mock' });
    else json(res, 401, { error: { code: 'authentication', message: 'API key not valid' } });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    const method = req.method ?? 'GET';
    const body = method === 'POST' ? await readBody(req) : {};
    const keyOk = this.keyOf(req) === this.expectedKey;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = String(v);
    this.requests.push({ method, path: url.pathname, body, keyOk, headers });
    if (!keyOk) return this.unauthorized(res);
    if (method === 'GET') return this.models(res);
    if (typeof this.scenario === 'object') return json(res, this.scenario.status, this.scenario.body, this.vendor === 'anthropic' ? { 'request-id': 'req_mock' } : { 'x-request-id': 'req_mock' });
    if (this.vendor === 'openai') return this.openai(res, body);
    if (this.vendor === 'anthropic') return this.anthropic(res, body);
    return this.gemini(res, body);
  }

  private models(res: ServerResponse): void {
    if (this.vendor === 'openai') json(res, 200, { object: 'list', data: [{ id: 'gpt-6-luna' }, { id: 'mock-unpriced' }] });
    else if (this.vendor === 'anthropic') json(res, 200, { data: [{ type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }], has_more: false });
    else json(res, 200, { models: [{ name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' }] });
  }

  private promptText(body: Record<string, unknown>): string {
    return JSON.stringify(body);
  }

  private answer(body: Record<string, unknown>): string {
    const s = this.promptText(body);
    if (this.scenario === 'image') return s.includes('image') ? '빨강' : '이미지 없음';
    if (this.scenario === 'tools' || this.scenario === 'tools_always') {
      return /progress_percent/.test(s) ? 'EMP-0001 의 SAFETY-101 진도율은 72% 입니다.' : '';
    }
    return 'OK-M0';
  }

  private wantsTool(body: Record<string, unknown>): boolean {
    if (this.scenario === 'tools_always') return true;
    return (this.scenario === 'tools') && !/progress_percent/.test(this.promptText(body));
  }

  private openai(res: ServerResponse, body: Record<string, unknown>): void {
    const usage = this.scenario === 'no_usage' ? undefined : { input_tokens: 40, output_tokens: 10, input_tokens_details: { cached_tokens: 0 } };
    const h = { 'x-request-id': 'req_mock' };
    if (this.wantsTool(body)) {
      const item = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_training_progress', arguments: '{"employee_id":"EMP-0001","course_code":"SAFETY-101"}' };
      return sse(res, [
        { data: { type: 'response.output_item.done', item } },
        { data: { type: 'response.completed', response: { output: [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'enc' }, item], ...(usage ? { usage } : {}) } } },
      ]);
    }
    const text = this.scenario === 'long' ? null : this.answer(body);
    const parts = text === null ? ['chunk0 ', 'chunk1 ', 'chunk2'] : [text];
    const events: Array<{ data: unknown }> = parts.map((p) => ({ data: { type: 'response.output_text.delta', delta: p } }));
    if (this.scenario === 'stream_error') {
      events.push({ data: { type: 'response.failed', response: { error: { code: 'server_error', message: 'boom' } } } });
    } else if (this.scenario !== 'no_terminal') {
      events.push({ data: { type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: parts.join('') }] }], ...(usage ? { usage } : {}) } } });
    }
    res.setHeader('x-request-id', h['x-request-id']);
    sse(res, events);
  }

  private anthropic(res: ServerResponse, body: Record<string, unknown>): void {
    const noUsage = this.scenario === 'no_usage';
    const events: Array<{ event: string; data: unknown }> = [
      { event: 'message_start', data: { type: 'message_start', message: { usage: noUsage ? {} : { input_tokens: 30, cache_creation_input_tokens: 0, cache_read_input_tokens: 10, output_tokens: 1 } } } },
      { event: 'ping', data: { type: 'ping' } },
      { event: 'future_event', data: { type: 'future_event' } },
    ];
    if (this.wantsTool(body)) {
      events.push(
        { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_training_progress', input: {} } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"employee_id":' } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"EMP-0001","course_code":"SAFETY-101"}' } } },
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
        { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } } },
        { event: 'message_stop', data: { type: 'message_stop' } },
      );
      return sse(res, events);
    }
    const parts = this.scenario === 'long' ? ['chunk0 ', 'chunk1 ', 'chunk2'] : [this.answer(body)];
    events.push({ event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
    for (const p of parts) events.push({ event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } } });
    events.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } });
    if (this.scenario === 'stream_error') {
      events.push({ event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } });
      return sse(res, events);
    }
    events.push({ event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, ...(noUsage ? {} : { usage: { output_tokens: 12 } }) } });
    if (this.scenario !== 'no_terminal') events.push({ event: 'message_stop', data: { type: 'message_stop' } });
    sse(res, events);
  }

  private gemini(res: ServerResponse, body: Record<string, unknown>): void {
    const usage = this.scenario === 'no_usage' ? undefined : { total_input_tokens: 11, total_output_tokens: 9, total_thought_tokens: 5, total_cached_tokens: 0, total_tokens: 25 };
    const events: Array<{ data: unknown }> = [{ data: { event_type: 'interaction.created', interaction: { status: 'in_progress' } } }];
    if (this.wantsTool(body)) {
      events.push(
        { data: { event_type: 'step.start', index: 0, step: { type: 'thought' } } },
        { data: { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'sig-1' } } },
        { data: { event_type: 'step.stop', index: 0 } },
        { data: { event_type: 'step.start', index: 1, step: { type: 'function_call', id: 'fc1', name: 'get_training_progress', arguments: {} } } },
        { data: { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"employee_id":"EMP-0001",' } } },
        { data: { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '"course_code":"SAFETY-101"}' } } },
        { data: { event_type: 'step.stop', index: 1 } },
        { data: { event_type: 'interaction.completed', interaction: { status: 'requires_action', ...(usage ? { usage } : {}) } } },
        { data: '[DONE]' },
      );
      return sse(res, events);
    }
    const parts = this.scenario === 'long' ? ['chunk0 ', 'chunk1 ', 'chunk2'] : [this.answer(body)];
    events.push({ data: { event_type: 'step.start', index: 0, step: { type: 'model_output' } } });
    for (const p of parts) events.push({ data: { event_type: 'step.delta', index: 0, delta: { type: 'text', text: p } } });
    events.push({ data: { event_type: 'step.stop', index: 0 } });
    if (this.scenario === 'stream_error') {
      events.push({ data: { event_type: 'error', error: { code: 'service_unavailable', message: 'busy' } } });
      return sse(res, events);
    }
    if (this.scenario !== 'no_terminal') {
      events.push({ data: { event_type: 'interaction.completed', interaction: { status: 'completed', ...(usage ? { usage } : {}) } } });
      events.push({ data: '[DONE]' });
    }
    sse(res, events);
  }
}
