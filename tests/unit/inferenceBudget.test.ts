import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGuardedFetch } from '../../src/main/net/http';
import { InferenceBudget, InferenceBudgetError } from '../../src/main/net/inferenceBudget';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'budget-'));
  file = join(dir, 'lab', 'inference-budget.json');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const reserveN = async (b: InferenceBudget, n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await b.reserve();
};

describe('InferenceBudget (상한 5회, 도구 스키마 거부 시 7회)', () => {
  it('파일이 없으면 0회 사용으로 시작한다', async () => {
    expect(await new InferenceBudget(file).status()).toEqual({
      readable: true,
      used: 0,
      limit: 5,
      remaining: 5,
      extended: false,
      rejectedToolVariants: [],
    });
  });

  it('5회까지 허용하고 6번째는 차단한다', async () => {
    const b = new InferenceBudget(file);
    await reserveN(b, 5);
    await expect(b.reserve()).rejects.toMatchObject({ name: 'InferenceBudgetError', kind: 'exhausted' });
    expect(await b.status()).toMatchObject({ used: 5, remaining: 0 });
  });

  it('변형 A(namespace) 거부가 기록되어야만 7회로 열리고 7회를 넘지 못한다', async () => {
    const b = new InferenceBudget(file);
    await reserveN(b, 5);
    expect(await b.recordToolSchemaRejection('additional_tools')).toBe(true);
    expect((await b.status()).limit).toBe(5);
    await expect(b.reserve()).rejects.toBeInstanceOf(InferenceBudgetError);

    expect(await b.recordToolSchemaRejection('namespace')).toBe(true);
    expect(await b.status()).toMatchObject({ limit: 7, remaining: 2, extended: true });
    await reserveN(b, 2);
    await expect(b.reserve()).rejects.toThrow(/상한\(7회\)/);
    expect((await b.status()).used).toBe(7);
  });

  it('재시작(새 인스턴스) 후에도 횟수와 확장 상태가 이어진다', async () => {
    const a = new InferenceBudget(file);
    await reserveN(a, 3);
    await a.recordToolSchemaRejection('namespace');
    const again = new InferenceBudget(file);
    expect(await again.status()).toMatchObject({ used: 3, limit: 7, rejectedToolVariants: ['namespace'] });
  });

  it('동시 요청에서도 정확히 상한만큼만 통과한다', async () => {
    const b = new InferenceBudget(file);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => b.reserve()));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(await b.status()).toMatchObject({ used: 5 });
  });

  it('파일이 손상되었거나 형식이 틀리면 차단한다(fail closed)', async () => {
    await mkdir(join(dir, 'lab'), { recursive: true });
    for (const bad of ['{ 손상', '[]', '{"version":1,"used":-1,"rejectedToolVariants":[]}', '{"version":1,"used":"2","rejectedToolVariants":[]}', '{"version":1,"used":0,"rejectedToolVariants":["x"]}', '{"version":2,"used":0,"rejectedToolVariants":[]}']) {
      await writeFile(file, bad);
      const b = new InferenceBudget(file);
      await expect(b.reserve()).rejects.toMatchObject({ kind: 'unreadable' });
      expect(await b.status()).toMatchObject({ readable: false, remaining: 0 });
    }
  });

  it('읽을 수 없는 경로(디렉터리)이면 차단한다', async () => {
    await mkdir(file, { recursive: true });
    const b = new InferenceBudget(file);
    await expect(b.reserve()).rejects.toMatchObject({ kind: 'unreadable' });
  });

  it('저장하지 못하면 요청을 허용하지 않는다', async () => {
    await writeFile(join(dir, 'lab'), 'file-not-dir');
    const b = new InferenceBudget(file);
    await expect(b.reserve()).rejects.toMatchObject({ kind: 'unreadable' });
  });

  it('거부 사실을 저장하지 못하면 상한을 열지 않는다', async () => {
    await writeFile(join(dir, 'lab'), 'file-not-dir');
    const b = new InferenceBudget(file);
    expect(await b.recordToolSchemaRejection('namespace')).toBe(false);
  });

  it('카운터 파일에는 횟수와 변형 이름만 있고 0600 권한이다', async () => {
    const b = new InferenceBudget(file);
    await b.reserve();
    await b.recordToolSchemaRejection('namespace');
    const raw = await readFile(file, 'utf8');
    expect(JSON.parse(raw)).toEqual({ version: 1, used: 1, rejectedToolVariants: ['namespace'] });
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});

describe('guarded fetch 의 추론 호출 계수', () => {
  const ok = () => Promise.resolve(new Response('{}'));
  const make = (b: InferenceBudget, impl = vi.fn(ok)) => ({
    impl,
    f: createGuardedFetch({ allowedRemoteHosts: ['api.openai.com'], liveAllowed: () => true, fetchImpl: impl, inferenceBudget: b }),
  });

  it('POST /v1/responses 만 전송 직전에 센다(GET /models, 토큰 요청은 세지 않음)', async () => {
    const b = new InferenceBudget(file);
    const { f } = make(b);
    await f('https://api.openai.com/v1/models');
    await f('https://api.openai.com/v1/responses', { method: 'GET' });
    expect((await b.status()).used).toBe(0);
    await f('https://api.openai.com/v1/responses', { method: 'POST', body: '{}' });
    await f('https://api.openai.com/v1//responses/', { method: 'post' });
    expect((await b.status()).used).toBe(2);
  });

  it('상한이면 네트워크로 내보내지 않는다', async () => {
    const b = new InferenceBudget(file);
    const { f, impl } = make(b);
    for (let i = 0; i < 5; i += 1) await f('https://api.openai.com/v1/responses', { method: 'POST' });
    await expect(f('https://api.openai.com/v1/responses', { method: 'POST' })).rejects.toBeInstanceOf(InferenceBudgetError);
    expect(impl).toHaveBeenCalledTimes(5);
  });

  it('서버 오류(실패)나 401 재시도 요청도 모두 센다', async () => {
    const b = new InferenceBudget(file);
    const impl = vi.fn(() => Promise.resolve(new Response('{}', { status: 401 })));
    const { f } = make(b, impl);
    await f('https://api.openai.com/v1/responses', { method: 'POST' });
    await f('https://api.openai.com/v1/responses', { method: 'POST' });
    const failing = vi.fn(() => Promise.reject(new Error('network')));
    const g = createGuardedFetch({ allowedRemoteHosts: ['api.openai.com'], liveAllowed: () => true, fetchImpl: failing, inferenceBudget: b });
    await expect(g('https://api.openai.com/v1/responses', { method: 'POST' })).rejects.toThrow('network');
    expect((await b.status()).used).toBe(3);
  });

  it('카운터를 쓸 수 없으면 요청을 보내지 않는다', async () => {
    await writeFile(join(dir, 'lab'), 'x');
    const { f, impl } = make(new InferenceBudget(file));
    await expect(f('https://api.openai.com/v1/responses', { method: 'POST' })).rejects.toBeInstanceOf(InferenceBudgetError);
    expect(impl).not.toHaveBeenCalled();
  });

  it('게이트가 닫혀 있으면 차단되며 카운터는 증가하지 않는다', async () => {
    const b = new InferenceBudget(file);
    const impl = vi.fn(ok);
    const f = createGuardedFetch({ allowedRemoteHosts: ['api.openai.com'], liveAllowed: () => false, fetchImpl: impl, inferenceBudget: b });
    await expect(f('https://api.openai.com/v1/responses', { method: 'POST' })).rejects.toThrow();
    expect((await b.status()).used).toBe(0);
    expect(impl).not.toHaveBeenCalled();
  });

  it('루프백 모의 서버의 /v1/responses 도 센다(테스트용 동일 경로)', async () => {
    const b = new InferenceBudget(file);
    const impl = vi.fn(ok);
    const f = createGuardedFetch({ allowedRemoteHosts: [], liveAllowed: () => false, fetchImpl: impl, inferenceBudget: b });
    await f('http://127.0.0.1:9/v1/responses', { method: 'POST' });
    expect((await b.status()).used).toBe(1);
  });
});
