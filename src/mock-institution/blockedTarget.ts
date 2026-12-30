import { createServer, type IncomingMessage, type Server } from 'node:http';

/**
 * 허용 목록 밖 대상을 흉내 내는 루프백 서버.
 * 실제 기관·외부 호스트로 요청하지 않고, 차단이 성공하면 요청 수가 0이어야 한다.
 *
 * 실행 환경이 열린 포트를 `cursor-port-probe`로 확인하는 HEAD / 는 브라우저 요청이 아니다.
 * 그 확인만 요청 수에서 빼고, 그 밖의 요청은 모두 센다.
 */
export class BlockedTargetServer {
  private server!: Server;
  port = 0;
  requestCount = 0;
  readonly requests: Array<{ method: string; url: string }> = [];

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      if (!isEnvironmentPortProbe(req)) {
        this.requestCount += 1;
        this.requests.push({ method: req.method ?? 'GET', url: req.url ?? '/' });
      }
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end('blocked-target');
    });
    this.port = await new Promise((resolve, reject) => {
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        if (!addr || typeof addr === 'string') reject(new Error('listen failed'));
        else resolve(addr.port);
      });
      this.server.on('error', reject);
    });
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

function isEnvironmentPortProbe(req: IncomingMessage): boolean {
  return req.method === 'HEAD' && (req.url === '/' || req.url === '') && req.headers['user-agent'] === 'cursor-port-probe';
}
