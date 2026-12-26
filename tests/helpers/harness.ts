import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGuardedFetch } from '../../src/main/net/http';
import { InferenceBudget } from '../../src/main/net/inferenceBudget';
import { OpenAIChatGPTProvider } from '../../src/main/providers/openai-chatgpt/adapter';
import { OPENAI_REMOTE_HOSTS } from '../../src/main/providers/openai-chatgpt/config';
import { SafeLogger } from '../../src/main/security/logger';
import { SecureStore, type Encryptor } from '../../src/main/security/secureStore';
import type { MockOpenAI } from './mockOpenAI';

/** 테스트 전용 가짜 암호화기. 실제 OS 보안 저장소(Keychain 등)가 아니므로 여기서의 통과는 OS 연동 증거가 아니다. */
export class FakeEncryptor implements Encryptor {
  available = true;
  constructor(private readonly backendName = 'fake_keychain') {}
  isAvailable(): Promise<boolean> {
    return Promise.resolve(this.available);
  }
  backend(): string {
    return this.backendName;
  }
  encrypt(plain: string): Promise<Buffer> {
    return Promise.resolve(Buffer.from(`ENC:${Buffer.from(plain, 'utf8').reverse().toString('base64')}`, 'utf8'));
  }
  decrypt(cipher: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> {
    const s = cipher.toString('utf8');
    if (!s.startsWith('ENC:')) throw new Error('decrypt 실패');
    return Promise.resolve({
      result: Buffer.from(Buffer.from(s.slice(4), 'base64').reverse()).toString('utf8'),
      shouldReEncrypt: false,
    });
  }
}

export interface Harness {
  dir: string;
  store: SecureStore;
  log: SafeLogger;
  provider: OpenAIChatGPTProvider;
  encryptor: FakeEncryptor;
  now: { t: number };
  cleanup(): Promise<void>;
  opened: string[];
  makeProvider(): OpenAIChatGPTProvider;
  budget: InferenceBudget;
}

export async function makeHarness(mock: MockOpenAI, opts: { browserOpts?: Parameters<MockOpenAI['browser']>[1]; countInference?: boolean } = {}): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'lab-'));
  const encryptor = new FakeEncryptor();
  const store = new SecureStore(join(dir, 'credentials'), encryptor);
  const log = new SafeLogger('test', { write: () => undefined });
  const now = { t: Date.now() };
  const opened: string[] = [];
  const budget = new InferenceBudget(join(dir, 'lab', 'inference-budget.json'));
  const fetchFn = createGuardedFetch({
    allowedRemoteHosts: OPENAI_REMOTE_HOSTS,
    liveAllowed: () => false,
    ...(opts.countInference ? { inferenceBudget: budget } : {}),
  });
  const makeProvider = () =>
    new OpenAIChatGPTProvider({
      store,
      hostIdFile: join(dir, 'chatgpt-host.json'),
      fetch: fetchFn,
      log,
      endpoints: mock.endpoints(),
      loopbackPort: 0,
      callbackTimeoutMs: 5000,
      now: () => now.t,
      openBrowser: async (url) => {
        opened.push(url);
        await mock.browser(url, opts.browserOpts);
      },
    });
  return {
    dir,
    store,
    log,
    encryptor,
    now,
    opened,
    provider: makeProvider(),
    makeProvider,
    budget,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

export async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
