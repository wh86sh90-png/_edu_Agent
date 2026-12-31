import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** M2 LIVE 시험용 로컬 OpenAI 모의 서버. 실제 api.openai.com 으로 나가지 않는다. */
export class M2MockOpenAiServer {
  private server!: Server;
  baseUrl = '';
  expectedKey = 'mock-key-000000000000000000';
  requests = 0;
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
    const usage = { input_tokens: 40, output_tokens: 10 };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_m2_mock' });
    if (!hasToolResult) {
      const item = { type: 'function_call', id: 'fc_1', call_id: `call_${this.requests}`, name: 'read_own_status', arguments: '{}' };
      res.end(`data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [item], usage } })}\n\n`);
      return;
    }
    const text = '현황을 확인했습니다';
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }], usage } })}\n\n`);
  }
}
