import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { LabRunner } from '../../src/main/lab/runner';
import { ResultStore } from '../../src/main/lab/results';
import { makeHarness, type Harness } from '../helpers/harness';
import { MockOpenAI } from '../helpers/mockOpenAI';

const mock = new MockOpenAI();
beforeAll(() => mock.start());
afterAll(() => mock.stop());

let h: Harness;
let results: ResultStore;
let runner: LabRunner;
const startedAt = Date.now() - 60_000;

beforeEach(async () => {
  mock.scenario = 'text';
  mock.revokeStatus = 200;
  h = await makeHarness(mock);
  results = new ResultStore(join(h.dir, 'results.json'));
  runner = new LabRunner({ provider: h.provider, results, evidence: 'MOCK', processStartedAt: startedAt });
  return () => h.cleanup();
});

describe('[MOCK] 검증 항목 러너 (항목 1~9 기록 로직)', () => {
  it('전체 시나리오를 모의 서버로 수행하고 항목별 MOCK 증거로 기록한다', async () => {
    expect((await runner.signIn()).status).toBe('PASS');
    expect((await runner.run('models')).row?.status).toBe('PASS');
    expect((await runner.run('text')).row?.status).toBe('PASS');
    expect((await runner.run('stream')).row?.status).toBe('PASS');
    mock.scenario = 'image_echo';
    const img = await runner.run('image');
    expect(img.summary).toBe('IMAGE-RECEIVED 빨강');
    expect(img.row?.status).toBe('PASS');
    mock.scenario = 'tool_call';
    const tools = await runner.run('tools');
    expect(tools.summary).toContain('72%');
    expect(tools.row?.status).toBe('PASS');
    const usage = await runner.run('usage');
    expect(usage.row).toMatchObject({ itemId: 9, status: 'NOT_TESTED', evidence: 'MANUAL' });
    expect((await runner.signOut()).status).toBe('PASS');
    const all = results.all();
    expect(all.filter((r) => r.evidence === 'MOCK').map((r) => r.itemId)).toEqual([1, 2, 3, 4, 5, 6, 8]);
    expect(all.some((r) => r.evidence === 'LIVE')).toBe(false);
  });

  it('도구 호출이 실패하면 FAIL 로 기록한다(성공 처리 금지)', async () => {
    await runner.signIn();
    mock.scenario = 'text';
    const out = await runner.run('tools');
    expect(out.row?.status).toBe('FAIL');
  });

  it('플랜 사용 scope 가 없으면 로그인 항목을 FAIL 로 기록한다', async () => {
    mock.grantScopes = 'openid profile email offline_access resource.invoke';
    const row = await runner.signIn();
    mock.grantScopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
    expect(row.status).toBe('FAIL');
  });

  it('재시작 검증은 이번 프로세스 이전의 로그인 기록이 있어야 PASS 로 인정한다', async () => {
    await runner.signIn();
    const same = await runner.run('persistence');
    expect(same.row).toBeUndefined();
    expect(results.get(7)).toBeUndefined();

    const later = new LabRunner({ provider: h.makeProvider(), results, evidence: 'MOCK', processStartedAt: Date.now() + 1000 });
    const r = await later.run('persistence');
    expect(r.row?.status).toBe('PASS');
  });

  it('원격 폐기가 확인되지 않으면 연결 해제 항목은 PASS 가 아니다', async () => {
    await runner.signIn();
    mock.revokeStatus = 500;
    expect((await runner.signOut()).status).toBe('FAIL');
  });
});

describe('[MOCK] 모델 선택·요청 수', () => {
  it('모델 목록은 한 번만 조회하고 이후 호출에서 재사용한다', async () => {
    await runner.signIn();
    const before = mock.modelsCalls;
    await runner.run('models');
    await runner.run('text');
    await runner.run('stream');
    expect(mock.modelsCalls - before).toBe(1);
  });

  it('지정 모델이 목록에 없으면 다른 모델로 대체하지 않고 실패한다', async () => {
    await runner.signIn();
    const strict = new LabRunner({ provider: h.provider, results, evidence: 'MOCK', processStartedAt: startedAt, preferredModel: 'not-listed' });
    const before = mock.responsesBodies.length;
    await expect(strict.run('text')).rejects.toThrow(/목록에 없/);
    expect(mock.responsesBodies.length).toBe(before);
  });

  it('지정 모델이 있으면 그 모델로 요청한다', async () => {
    await runner.signIn();
    const pinned = new LabRunner({ provider: h.provider, results, evidence: 'MOCK', processStartedAt: startedAt, preferredModel: 'mock-model-a' });
    await pinned.run('text');
    expect(mock.responsesBodies.at(-1)).toMatchObject({ model: 'mock-model-a' });
  });
});

describe('ResultStore 정책', () => {
  it('라이브 게이트가 닫히면 LIVE 증거 기록을 거부한다', async () => {
    const s = new ResultStore(join(h.dir, 'r2.json'), () => false);
    await expect(s.record(1, 'PASS', 'LIVE', 'x')).rejects.toThrow(/게이트/);
  });

  it('DOC 증거만으로 PASS/FAIL 을 기록할 수 없다', async () => {
    const s = new ResultStore(join(h.dir, 'r3.json'), () => true);
    await expect(s.record(1, 'PASS', 'DOC', 'x')).rejects.toThrow(/DOC/);
    await expect(s.record(1, 'FAIL', 'DOC', 'x')).rejects.toThrow(/DOC/);
    await expect(s.record(99, 'PASS', 'MOCK', 'x')).rejects.toThrow();
  });

  it('기록은 파일에 저장되고 다시 읽힌다', async () => {
    const f = join(h.dir, 'r4.json');
    await new ResultStore(f, () => true).record(2, 'PASS', 'MOCK', 'n');
    const s = new ResultStore(f, () => true);
    await s.load();
    expect(s.get(2)?.status).toBe('PASS');
    expect(s.all()).toHaveLength(10);
    expect(s.all().filter((r) => r.status === 'NOT_TESTED')).toHaveLength(9);
  });
});
