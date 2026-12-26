import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_GATE_ENV, ApiGateClosedError, allowedApiVendors, isApiVendorAllowed } from '../../src/main/live/apiGate';
import { LIVE_CONSENT_ENV, LIVE_CONSENT_VALUE, LiveNotAllowedError } from '../../src/main/live/gate';
import { ApiBudget, ApiBudgetError } from '../../src/main/net/apiBudget';
import { createApiFetch } from '../../src/main/net/apiFetch';
import { createGuardedFetch } from '../../src/main/net/http';
import { InferenceBudget } from '../../src/main/net/inferenceBudget';
import { classifyOpenAiApi } from '../../src/main/api/openaiApiClient';
import { worstCaseForBody } from '../../src/main/api/requestCost';
import { estimateInputTokens, priceFor, priceTableFresh } from '../../src/main/api/pricing';
import { ApiKeyStore, validateApiKey } from '../../src/main/credentials/apiKeyStore';
import { SecureStore } from '../../src/main/security/secureStore';
import { redactString, unregisterSecret } from '../../src/main/security/redactor';
import { FakeEncryptor } from '../helpers/harness';
import { readdir, readFile } from 'node:fs/promises';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apisafety-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const ok = () => Promise.resolve(new Response('{}'));
const limits = { maxRequests: 8, maxCatalogRequests: 10, maxCostUsd: 0.05 };
const body = JSON.stringify({ model: 'gpt-6-luna', input: 'hi', max_output_tokens: 1024 });

describe('API 게이트', () => {
  it('기본값은 닫힘이고 정확한 형식일 때만 적은 공급사가 열린다', () => {
    expect(allowedApiVendors({}).size).toBe(0);
    expect(isApiVendorAllowed('openai', { [API_GATE_ENV]: 'USER_APPROVED_COST:openai' })).toBe(true);
    expect(isApiVendorAllowed('gemini', { [API_GATE_ENV]: 'USER_APPROVED_COST:openai' })).toBe(false);
    expect(allowedApiVendors({ [API_GATE_ENV]: 'USER_APPROVED_COST:openai,anthropic,gemini' }).size).toBe(3);
  });

  it.each(['1', 'true', 'USER_APPROVED_COST:', 'USER_APPROVED_COST:openai,', 'USER_APPROVED_COST:openai,foo', 'user_approved_cost:openai', 'USER_APPROVED_COST: openai'])(
    '잘못된 값 %s 은 전부 닫는다',
    (v) => expect(allowedApiVendors({ [API_GATE_ENV]: v }).size).toBe(0),
  );

  it('이 테스트 프로세스에서는 두 게이트 모두 닫혀 있다', () => {
    expect(allowedApiVendors().size).toBe(0);
    expect(process.env[LIVE_CONSENT_ENV]).not.toBe(LIVE_CONSENT_VALUE);
  });
});

describe('게이트와 카운터 분리', () => {
  const apiFetch = (gate: boolean, budget: ApiBudget, impl = vi.fn(ok)) => ({
    impl,
    f: createApiFetch({ vendor: 'openai', allowedRemoteHosts: ['api.openai.com'], isOpen: () => gate, budget, classify: classifyOpenAiApi, worstCaseMicroUsd: worstCaseForBody, fetchImpl: impl }),
  });

  it('GT-02: API 게이트만 열어도 구독 연결의 api.openai.com·auth.openai.com 요청은 전송 0건이다', async () => {
    const env = { [API_GATE_ENV]: 'USER_APPROVED_COST:openai,anthropic,gemini' };
    expect(allowedApiVendors(env).size).toBe(3);
    const subBudget = new InferenceBudget(join(dir, 'lab', 'inference-budget.json'));
    const impl = vi.fn(ok);
    const sub = createGuardedFetch({ allowedRemoteHosts: ['auth.openai.com', 'api.openai.com'], liveAllowed: () => env[LIVE_CONSENT_ENV as never] === LIVE_CONSENT_VALUE, fetchImpl: impl, inferenceBudget: subBudget });
    await expect(sub('https://api.openai.com/v1/responses', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(LiveNotAllowedError);
    await expect(sub('https://auth.openai.com/api/accounts/oauth/token', { method: 'POST' })).rejects.toBeInstanceOf(LiveNotAllowedError);
    expect(impl).not.toHaveBeenCalled();
    expect((await subBudget.status()).used).toBe(0);
  });

  it('GT-03: 구독 게이트만 열려도 API 연결은 닫혀 있다', async () => {
    const budget = new ApiBudget(join(dir, 'a.json'), limits);
    const { f, impl } = apiFetch(isApiVendorAllowed('openai', { [LIVE_CONSENT_ENV]: LIVE_CONSENT_VALUE }), budget);
    await expect(f('https://api.openai.com/v1/responses', { method: 'POST', body })).rejects.toBeInstanceOf(ApiGateClosedError);
    expect(impl).not.toHaveBeenCalled();
    expect((await budget.status()).requests).toBe(0);
  });

  it('API 연결은 자기 호스트 밖의 요청과 분류표에 없는 경로를 보내지 않는다', async () => {
    const budget = new ApiBudget(join(dir, 'a.json'), limits);
    const { f, impl } = apiFetch(true, budget);
    await expect(f('https://auth.openai.com/api/accounts/oauth/token', { method: 'POST' })).rejects.toThrow(/허용 목록/);
    await expect(f('https://api.anthropic.com/v1/messages', { method: 'POST', body })).rejects.toThrow(/허용 목록/);
    await expect(f('https://api.openai.com/v1/chat/completions', { method: 'POST', body })).rejects.toThrow(/분류표/);
    await expect(f('https://api.openai.com/v1/responses/resp_1/cancel', { method: 'POST' })).rejects.toThrow(/분류표/);
    expect(impl).not.toHaveBeenCalled();
  });

  it('BG-01: API 호출은 구독 카운터를 늘리지 않는다', async () => {
    const sub = new InferenceBudget(join(dir, 'lab', 'inference-budget.json'));
    const budget = new ApiBudget(join(dir, 'lab', 'api-budget.openai-api.json'), limits);
    const { f } = apiFetch(true, budget);
    for (let i = 0; i < 5; i += 1) await f('https://api.openai.com/v1/responses', { method: 'POST', body });
    expect((await budget.status()).requests).toBe(5);
    expect((await sub.status()).used).toBe(0);
  });

  it('가격표에 없는 모델과 오래된 가격표는 전송 전에 막는다', () => {
    expect(() => worstCaseForBody(JSON.stringify({ model: 'unknown', max_output_tokens: 10 }))).toThrow(ApiBudgetError);
    expect(() => worstCaseForBody(JSON.stringify({ model: 'gpt-6-luna' }))).toThrow(/최대 출력/);
    expect(() => worstCaseForBody(JSON.stringify({ model: 'gpt-6-luna', max_output_tokens: 10, input: 'x'.repeat(9000) }))).toThrow(/입력 토큰/);
    expect(priceTableFresh(new Date('2027-03-01T00:00:00Z'))).toBe(false);
    expect(() => worstCaseForBody(body, () => new Date('2027-03-01T00:00:00Z'))).toThrow(/가격표 확인일/);
  });

  it('입력 추정은 이미지 데이터를 빼고 이미지 최악 토큰을 더한다', () => {
    const price = priceFor('gemini-3.5-flash-lite')!;
    const img = JSON.stringify({ input: [{ data: 'A'.repeat(5000) }] });
    expect(estimateInputTokens(img, price)).toBeLessThan(2000 + 1120);
  });

  it('모델 목록 조회도 횟수 상한이 있다', async () => {
    const budget = new ApiBudget(join(dir, 'a.json'), { ...limits, maxCatalogRequests: 2 });
    const { f } = apiFetch(true, budget);
    await f('https://api.openai.com/v1/models');
    await f('https://api.openai.com/v1/models');
    await expect(f('https://api.openai.com/v1/models')).rejects.toThrow(/모델 목록/);
  });

  it('동시 요청에서도 상한만큼만 통과한다', async () => {
    const budget = new ApiBudget(join(dir, 'a.json'), limits);
    const r = await Promise.allSettled(Array.from({ length: 20 }, () => budget.reserveInference(100)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(8);
  });

  it('카운터를 저장할 수 없으면 요청을 보내지 않는다', async () => {
    await writeFile(join(dir, 'lab'), 'x');
    const budget = new ApiBudget(join(dir, 'lab', 'a.json'), limits);
    const { f, impl } = apiFetch(true, budget);
    await expect(f('https://api.openai.com/v1/responses', { method: 'POST', body })).rejects.toThrow(/카운터/);
    expect(impl).not.toHaveBeenCalled();
  });
});

describe('API Key 저장과 마스킹', () => {
  const KEY = 'mock-secret-key-ABCDEFGHIJKLMNOP';

  it('형식 검사 오류 메시지에 입력값을 넣지 않는다', () => {
    expect(() => validateApiKey('short')).toThrow(/길이/);
    expect(() => validateApiKey(`${KEY} 공백`)).toThrow(/문자/);
    try {
      validateApiKey(`${KEY}\n`);
    } catch (e) {
      expect((e as Error).message).not.toContain('mock-secret');
    }
    expect(validateApiKey(`  ${KEY}  `)).toBe(KEY);
  });

  it('암호화해 저장하고, 저장 파일에 평문이 없으며, 상태에는 키가 없다', async () => {
    const store = new SecureStore(join(dir, 'api-credentials'), new FakeEncryptor());
    const keys = new ApiKeyStore(store);
    expect(await keys.status('openai')).toEqual({ saved: false });
    const st = await keys.save('openai', KEY);
    expect(st.saved).toBe(true);
    expect(JSON.stringify(st)).not.toContain(KEY);
    for (const n of await readdir(join(dir, 'api-credentials'))) {
      expect((await readFile(join(dir, 'api-credentials', n))).toString('utf8')).not.toContain(KEY);
    }
    expect(await keys.load('openai')).toBe(KEY);
    expect(redactString(`echo ${KEY} end`)).not.toContain(KEY);
    unregisterSecret(KEY);
  });

  it('평문 백엔드에서는 저장을 거부한다', async () => {
    const keys = new ApiKeyStore(new SecureStore(join(dir, 'c'), new FakeEncryptor('basic_text')));
    await expect(keys.save('gemini', KEY)).rejects.toThrow(/보안 저장소/);
  });

  it('교체 저장이 실패하면 기존 키를 유지하고, 삭제 뒤에는 키가 없다', async () => {
    const enc = new FakeEncryptor();
    const keys = new ApiKeyStore(new SecureStore(join(dir, 'c'), enc));
    await keys.save('anthropic', KEY);
    enc.available = false;
    await expect(keys.save('anthropic', 'another-key-000000000000000')).rejects.toThrow();
    enc.available = true;
    expect(await keys.load('anthropic')).toBe(KEY);
    await keys.delete('anthropic');
    expect(await keys.load('anthropic')).toBeNull();
    unregisterSecret(KEY);
  });

  it('API Key 형태, 헤더, 쿼리 key= 를 가린다', () => {
    const out = redactString('k sk-proj-abcdefghijklmnop1234 and AIzaSyA-abcdefghijklmnopqrstuvwx "x-api-key":"zzz" GET /v1beta/models?key=SECRETVALUE1 api_key=SECRETVALUE2');
    expect(out).not.toMatch(/abcdefghijklmnop1234|AIzaSyA|SECRETVALUE1|SECRETVALUE2/);
  });
});
