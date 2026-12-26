import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LabRunner } from '../../src/main/lab/runner';
import { ResultStore } from '../../src/main/lab/results';
import { InferenceBudget } from '../../src/main/net/inferenceBudget';
import { makeHarness, type Harness } from '../helpers/harness';
import { MockOpenAI } from '../helpers/mockOpenAI';

const mock = new MockOpenAI();
beforeAll(() => mock.start());
afterAll(() => mock.stop());

let h: Harness;
let results: ResultStore;
let runner: LabRunner;
const mkRunner = (extra: Partial<ConstructorParameters<typeof LabRunner>[0]> = {}): LabRunner =>
  new LabRunner({ session: h.provider, inference: h.provider, results, evidence: 'MOCK', processStartedAt: startedAt, budget: h.budget, ...extra });
const startedAt = Date.now() - 60_000;

beforeEach(async () => {
  mock.scenario = 'text';
  mock.revokeStatus = 200;
  mock.rejectNamespaceTools = false;
  h = await makeHarness(mock, { countInference: true });
  results = new ResultStore(join(h.dir, 'results.json'));
  runner = mkRunner();
  return () => h.cleanup();
});

describe('[MOCK] 검증 항목 러너 (항목 1~9 기록 로직)', () => {
  it('전체 시나리오를 모의 서버로 수행하고 항목별 MOCK 증거로 기록한다', async () => {
    expect((await runner.signIn()).status).toBe('PASS');
    expect((await runner.run('models')).row?.status).toBe('PASS');
    runner.selectModel('mock-model-a');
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
    expect(await h.budget.status()).toMatchObject({ used: 5, limit: 5, remaining: 0, extended: false });
  });

  it('도구 호출이 실패하면 FAIL 로 기록한다(성공 처리 금지)', async () => {
    await runner.signIn();
    await runner.run('models');
    runner.selectModel('mock-model-a');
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

    const restarted = h.makeProvider();
    const later = mkRunner({ session: restarted, inference: restarted, processStartedAt: Date.now() + 1000 });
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
    runner.selectModel('mock-model-a');
    await runner.run('text');
    await runner.run('stream');
    expect(mock.modelsCalls - before).toBe(1);
  });

  it('모델을 직접 고르기 전에는 추론 요청을 보내지 않는다(자동으로 첫 모델을 쓰지 않는다)', async () => {
    await runner.signIn();
    await runner.run('models');
    const before = mock.responsesBodies.length;
    for (const k of ['text', 'stream', 'image', 'tools'] as const) {
      await expect(runner.run(k)).rejects.toThrow(/모델을 직접 선택/);
    }
    expect(mock.responsesBodies.length).toBe(before);
    expect((await h.budget.status()).used).toBe(0);
  });

  it('목록에 없는 모델은 선택할 수 없고, 목록 조회 전에는 아무것도 선택할 수 없다', async () => {
    await runner.signIn();
    expect(() => runner.selectModel('mock-model-a')).toThrow(/목록에 없/);
    await runner.run('models');
    expect(() => runner.selectModel('mock-hidden')).toThrow(/목록에 없/);
    expect(() => runner.selectModel(123)).toThrow();
    expect(runner.getModelState()).toEqual({ available: ['mock-model-a'], selected: null });
    runner.selectModel('mock-model-a');
    expect(runner.getModelState().selected).toBe('mock-model-a');
  });

  it('지정 모델(AI_LAB_MODEL)이 목록에 없으면 다른 모델로 대체하지 않고 실패한다', async () => {
    await runner.signIn();
    const strict = mkRunner({ preferredModel: 'not-listed' });
    const before = mock.responsesBodies.length;
    await expect(strict.run('text')).rejects.toThrow(/목록에 없/);
    expect(mock.responsesBodies.length).toBe(before);
  });

  it('지정 모델이 있으면 명시적 선택으로 간주해 그 모델로 요청한다', async () => {
    await runner.signIn();
    const pinned = mkRunner({ preferredModel: 'mock-model-a' });
    await pinned.run('text');
    expect(mock.responsesBodies.at(-1)).toMatchObject({ model: 'mock-model-a' });
  });
});

describe('[MOCK] 실패/미완료 이벤트와 한도 오류', () => {
  beforeEach(async () => {
    await runner.signIn();
    await runner.run('models');
    runner.selectModel('mock-model-a');
  });

  it('스트림 중 response.failed 오류 코드를 결과에 표시한다', async () => {
    mock.scenario = 'stream_failed_usage_limit';
    const out = await runner.run('text');
    expect(out.row?.status).toBe('FAIL');
    expect(out.summary).toContain('subscription_sharing_usage_limit_exceeded');
    expect(out.row?.note).toContain('subscription_sharing_usage_limit_exceeded');
  });

  it('한도 초과 오류 뒤에는 이후 추론 요청을 보내지 않는다', async () => {
    mock.scenario = 'stream_failed_usage_limit';
    await runner.run('stream');
    mock.scenario = 'text';
    const sent = mock.responsesBodies.length;
    for (const k of ['text', 'stream', 'image', 'tools'] as const) {
      await expect(runner.run(k)).rejects.toThrow(/사용 한도 오류/);
    }
    expect(mock.responsesBodies.length).toBe(sent);
    expect((await h.budget.status()).used).toBe(1);
  });

  it('HTTP 429 한도 오류도 코드를 표시하고 이후 추론을 막는다', async () => {
    mock.scenario = { status: 429, body: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } };
    const out = await runner.run('image');
    expect(out.row?.status).toBe('FAIL');
    expect(out.summary).toMatch(/subscription_sharing_usage_limit_exceeded.*HTTP 429/);
    mock.scenario = 'text';
    await expect(runner.run('text')).rejects.toThrow(/사용 한도 오류/);
  });

  it('미완료(incomplete) 사유를 표시하고 성공으로 보지 않는다', async () => {
    mock.scenario = 'incomplete';
    const out = await runner.run('text');
    expect(out.row?.status).toBe('FAIL');
    expect(out.summary).toContain('max_output_tokens');
  });

  it('한도와 무관한 오류는 이후 추론을 막지 않는다', async () => {
    mock.scenario = { status: 500, body: {} };
    expect((await runner.run('text')).row?.status).toBe('FAIL');
    mock.scenario = 'text';
    expect((await runner.run('text')).row?.status).toBe('PASS');
  });
});

describe('[MOCK] 추론 호출 상한', () => {
  let base = 0;
  const sent = () => mock.responsesBodies.length - base;
  beforeEach(async () => {
    await runner.signIn();
    await runner.run('models');
    runner.selectModel('mock-model-a');
    base = mock.responsesBodies.length;
  });

  it('성공·실패와 무관하게 5회째까지만 전송하고 6번째는 전송 없이 차단한다', async () => {
    mock.scenario = { status: 500, body: {} };
    for (let i = 0; i < 5; i += 1) await runner.run('text');
    expect(sent()).toBe(5);
    await expect(runner.run('text')).rejects.toThrow(/상한\(5회\)/);
    expect(sent()).toBe(5);
    expect(await h.budget.status()).toMatchObject({ used: 5, limit: 5, remaining: 0 });
  });

  it('도구 스키마 거부가 없으면 7회로 열리지 않는다', async () => {
    for (let i = 0; i < 5; i += 1) await runner.run('stream');
    await expect(runner.run('text')).rejects.toThrow(/상한\(5회\)/);
    await expect(runner.run('tools_b')).rejects.toThrow(/변형 A/);
  });

  it('변형 B 는 변형 A 가 스키마 문제로 거부되기 전에는 요청 없이 막힌다', async () => {
    mock.scenario = 'tool_call';
    await expect(runner.run('tools_b')).rejects.toThrow(/거부된 뒤에만/);
    expect(sent()).toBe(0);
  });

  it('변형 A 거부 사유(param)를 표시하고 상한을 7회로 열며, 이후 B 만 실행할 수 있다', async () => {
    mock.scenario = 'tool_call';
    mock.rejectNamespaceTools = true;
    const a = await runner.run('tools');
    expect(a.row?.status).toBe('FAIL');
    expect(a.summary).toContain('param=tools[0].type');
    expect(a.summary).toContain('subscription_sharing_unsupported_capability');
    expect(a.summary).toContain('HTTP 400');
    expect(a.summary).not.toContain('example');
    expect(a.summary).toContain('[REDACTED]');
    expect(await h.budget.status()).toMatchObject({ used: 1, limit: 7, extended: true, rejectedToolVariants: ['namespace'] });

    await expect(runner.run('tools')).rejects.toThrow(/이미 거부/);
    const b = await runner.run('tools_b');
    expect(b.row?.status).toBe('PASS');
    expect(b.row?.note).toContain('additional_tools');
    expect(mock.responsesBodies.at(-1)?.tools).toBeUndefined();
    expect((mock.responsesBodies.at(-1)?.input as Array<{ type?: string }>)[0]?.type).toBe('additional_tools');
    expect((await h.budget.status()).used).toBe(3);
  });

  it('도구 스키마 거부 후에도 어떤 경우에도 7회를 넘지 못한다', async () => {
    mock.rejectNamespaceTools = true;
    mock.scenario = 'tool_call';
    await runner.run('tools');
    mock.scenario = { status: 500, body: {} };
    for (let i = 0; i < 6; i += 1) {
      await runner.run('text').catch(() => undefined);
    }
    expect(sent()).toBe(7);
    await expect(runner.run('text')).rejects.toThrow(/상한\(7회\)/);
    await expect(runner.run('stream')).rejects.toThrow(/상한\(7회\)/);
    expect(sent()).toBe(7);
    expect((await h.budget.status()).used).toBe(7);
  });

  it('모델·한도 문제로 인한 400/429 는 도구 스키마 거부로 취급하지 않는다', async () => {
    mock.scenario = { status: 400, body: { error: { code: 'invalid_request_error', param: 'model', message: 'bad model' } } };
    const out = await runner.run('tools');
    expect(out.row?.status).toBe('FAIL');
    expect(await h.budget.status()).toMatchObject({ limit: 5, extended: false, rejectedToolVariants: [] });
  });

  it('도구 루프는 2회 요청 안에서 끝나지 않으면 3번째 요청 없이 실패한다', async () => {
    mock.scenario = 'tool_call_always';
    const out = await runner.run('tools');
    expect(out.row?.status).toBe('FAIL');
    expect(sent()).toBe(2);
  });

  it('카운터는 새 프로세스(새 인스턴스)에서도 이어진다', async () => {
    await runner.run('text');
    await runner.run('stream');
    const again = new InferenceBudget(join(h.dir, 'lab', 'inference-budget.json'));
    expect(await again.status()).toMatchObject({ used: 2, remaining: 3 });
  });

  it('카운터 파일을 읽지 못하면 추론 요청을 보내지 않는다(fail closed)', async () => {
    const file = join(h.dir, 'lab', 'inference-budget.json');
    await mkdir(join(h.dir, 'lab'), { recursive: true });
    await writeFile(file, '{ 손상');
    const before = mock.responsesBodies.length;
    await expect(runner.run('text')).rejects.toThrow(/카운터/);
    expect(mock.responsesBodies.length).toBe(before);
    expect((await h.budget.status()).readable).toBe(false);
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
