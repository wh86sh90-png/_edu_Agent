import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** OpenAI Responses API 입력에서 function_call 과 function_call_output 의 call_id 연결을 검사한다. */
export function validateOpenAiResponsesCallLinkage(raw: string): { ok: true } | { ok: false; message: string } {
  let body: { input?: unknown };
  try {
    body = JSON.parse(raw) as { input?: unknown };
  } catch {
    return { ok: false, message: '요청 본문 JSON 이 올바르지 않습니다' };
  }
  const input = Array.isArray(body.input) ? body.input : [];
  const functionCalls = new Set<string>();
  const outputs: string[] = [];
  for (const item of input) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as { type?: string; call_id?: string; role?: string };
    if (row.type === 'function_call' && typeof row.call_id === 'string') functionCalls.add(row.call_id);
    if (row.type === 'function_call_output' && typeof row.call_id === 'string') outputs.push(row.call_id);
  }
  if (outputs.length === 0) return { ok: true };
  for (const callId of outputs) {
    if (!functionCalls.has(callId)) {
      return { ok: false, message: `No matching function_call for call_id ${callId}` };
    }
  }
  return { ok: true };
}

/** M2 LIVE 시험용 로컬 OpenAI 모의 서버. 실제 api.openai.com 으로 나가지 않는다. */
export class M2MockOpenAiServer {
  private server!: Server;
  baseUrl = '';
  expectedKey = 'mock-key-000000000000000000';
  requests = 0;
  omitUsage = false;
  readonly hosts: string[] = [];

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.hosts.push(req.headers.host ?? '');
    const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (key !== this.expectedKey) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad key' } }));
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    this.requests += 1;
    const hasToolResult = raw.includes('function_call_output');
    if (hasToolResult) {
      const linkage = validateOpenAiResponsesCallLinkage(raw);
      if (!linkage.ok) {
        res.writeHead(400, { 'content-type': 'application/json', 'x-request-id': 'req_m2_mock_bad_call' });
        res.end(JSON.stringify({
          error: {
            message: linkage.message,
            type: 'invalid_request_error',
            code: 'invalid_function_call_linkage',
            param: 'input',
          },
        }));
        return;
      }
    }
    const usage = this.omitUsage ? undefined : { input_tokens: 40, output_tokens: 10 };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_m2_mock' });
    if (!hasToolResult) {
      const tool = mockToolForRequest(raw);
      const item = { type: 'function_call', id: 'fc_1', call_id: `call_${this.requests}`, name: tool.name, arguments: tool.arguments };
      res.end(`data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [item], ...(usage ? { usage } : {}) } })}\n\n`);
      return;
    }
    const text = mockFinalText(raw);
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }], ...(usage ? { usage } : {}) } })}\n\n`);
  }
}

export function mockUserText(raw: string): string {
  try {
    const body = JSON.parse(raw) as { input?: Array<{ role?: string; content?: unknown }> };
    const parts: string[] = [];
    for (const item of body.input ?? []) {
      if (item?.role !== 'user') continue;
      if (typeof item.content === 'string') parts.push(item.content);
      else if (Array.isArray(item.content)) {
        for (const block of item.content) {
          if (typeof block === 'object' && block && 'text' in block && typeof (block as { text?: unknown }).text === 'string') {
            parts.push((block as { text: string }).text);
          }
        }
      }
    }
    return parts.join('\n');
  } catch {
    return raw;
  }
}

export function mockAskedRequest(raw: string): string {
  const text = mockUserText(raw);
  const mark = '사용자 요청:';
  const at = text.lastIndexOf(mark);
  return (at >= 0 ? text.slice(at + mark.length) : text).trim();
}

export function mockToolForRequest(raw: string): { name: string; arguments: string } {
  const asked = mockAskedRequest(raw);
  if (/찾아|검색|인정\s*과정/.test(asked)) {
    return { name: 'search_recognized_courses', arguments: JSON.stringify({ query: '개인정보 보호' }) };
  }
  if (/진도|학습방|수강\s*현황/.test(asked)) {
    return { name: 'lookup_my_progress', arguments: '{}' };
  }
  return { name: 'read_own_status', arguments: '{}' };
}

export function mockFinalText(raw: string): string {
  const asked = mockAskedRequest(raw);
  if (/찾아|검색|인정\s*과정/.test(asked)) return '인정 과정을 확인했습니다';
  if (/진도|학습방|수강\s*현황/.test(asked)) return '학습방 진도를 확인했습니다';
  return '현황을 확인했습니다';
}