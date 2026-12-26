import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiLab, type ApiRunKind } from '../../src/main/api/apiLab';
import { AnthropicApiClient, classifyAnthropicApi, ANTHROPIC_VERSION } from '../../src/main/api/anthropicApiClient';
import { GeminiApiClient, classifyGeminiApi } from '../../src/main/api/geminiApiClient';
import { OpenAiApiClient, classifyOpenAiApi } from '../../src/main/api/openaiApiClient';
import { worstCaseForBody } from '../../src/main/api/requestCost';
import type { ModelClient } from '../../src/main/api/types';
import { ApiBudget } from '../../src/main/net/apiBudget';
import { createApiFetch } from '../../src/main/net/apiFetch';
import { MockApiServer, type ApiScenario, type Vendor } from '../helpers/mockApiServers';

const VENDORS: Vendor[] = ['openai', 'anthropic', 'gemini'];
const MODEL: Record<Vendor, string> = { openai: 'gpt-6-luna', anthropic: 'claude-haiku-5-5', gemini: 'gemini-3.5-flash-lite' };
const servers = Object.fromEntries(VENDORS.map((v) => [v, new MockApiServer(v)])) as Record<Vendor, MockApiServer>;

beforeAll(async () => {
  for (const s of Object.values(servers)) await s.start();
});
afterAll(async () => {
  for (const s of Object.values(servers)) await s.stop();
});

interface Rig {
  lab: ApiLab;
  budget: ApiBudget;
  dir: string;
  sent: string[];
}

async function rig(vendor: Vendor, opts: { key?: string | null; gate?: boolean; limits?: { maxRequests: number; maxCatalogRequests: number; maxCostUsd: number } } = {}): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'api-'));
  const budget = new ApiBudget(join(dir, 'lab', `api-budget.${vendor}.json`), opts.limits ?? { maxRequests: 8, maxCatalogRequests: 10, maxCostUsd: 0.05 });
  const s = servers[vendor];
  const sent: string[] = [];
  const classify = vendor === 'openai' ? classifyOpenAiApi : vendor === 'anthropic' ? classifyAnthropicApi : classifyGeminiApi;
  const fetch = createApiFetch({
    vendor,
    allowedRemoteHosts: [],
    isOpen: () => opts.gate ?? false,
    budget,
    classify,
    worstCaseMicroUsd: (b) => worstCaseForBody(b),
    fetchImpl: (u, i) => {
      sent.push(u);
      return globalThis.fetch(u, i);
    },
  });
  const deps = { fetch, budget, loadKey: async () => (opts.key === undefined ? s.expectedKey : opts.key) };
  const client: ModelClient =
    vendor === 'openai'
      ? new OpenAiApiClient({ ...deps, baseUrl: `${s.baseUrl}/v1` })
      : vendor === 'anthropic'
        ? new AnthropicApiClient({ ...deps, baseUrl: `${s.baseUrl}/v1` })
        : new GeminiApiClient({ ...deps, baseUrl: s.baseUrl });
  return { lab: new ApiLab(client, budget), budget, dir, sent };
}

beforeEach(() => {
  for (const s of Object.values(servers)) {
    s.scenario = 'text';
    s.requests.length = 0;
  }
});

describe.each(VENDORS)('[MOCK] %s 공식 API 클라이언트', (vendor) => {
  const s = () => servers[vendor];

  it('모델 목록을 조회하고 가격표에 있는 모델만 선택할 수 있다', async () => {
    const r = await rig(vendor);
    const ids = await r.lab.listModels();
    expect(ids).toContain(MODEL[vendor]);
    if (vendor === 'openai') expect(() => r.lab.selectModel('mock-unpriced')).toThrow(/가격표/);
    expect(() => r.lab.selectModel('not-listed')).toThrow(/목록에 없/);
    r.lab.selectModel(MODEL[vendor]);
    expect(r.lab.modelState().selected).toBe(MODEL[vendor]);
    expect((await r.budget.status()).catalogRequests).toBe(1);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('모델을 고르기 전에는 추론 요청을 보내지 않는다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    await expect(r.lab.run('text')).rejects.toThrow(/모델을 직접 선택/);
    expect(s().inferenceCount()).toBe(0);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('키가 없으면 요청을 보내지 않고, 환경변수 키는 쓰지 않는다', async () => {
    const r = await rig(vendor, { key: null });
    await expect(r.lab.listModels()).rejects.toThrow();
    expect(r.sent).toHaveLength(0);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('틀린 키는 401 로 분류되고 재시도하지 않는다', async () => {
    const r = await rig(vendor, { key: 'wrong-key-0000000000000000' });
    await expect(r.lab.listModels()).rejects.toMatchObject({ normalized: { status: 401, recovery: 'CHECK_CONFIGURATION', fallbackAllowed: false } });
    expect(s().requests).toHaveLength(1);
    await rm(r.dir, { recursive: true, force: true });
  });

  it.each<[ApiRunKind, ApiScenario]>([
    ['text', 'text'],
    ['stream', 'long'],
    ['image', 'image'],
    ['tools', 'tools'],
  ])('%s 실행이 모의 서버에서 성공하고 사용량이 정산된다', async (kind, scenario) => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = scenario;
    const out = await r.lab.run(kind);
    expect(out.ok, out.summary).toBe(true);
    expect(out.requests).toBe(kind === 'tools' ? 2 : 1);
    expect(out.usage?.inputTokens).toBeGreaterThan(0);
    const st = await r.budget.status();
    expect(st.requests).toBe(out.requests);
    expect(st.unsettled).toBe(0);
    expect(st.costUsd).toBeGreaterThan(0);
    expect(st.costUsd).toBeLessThan(0.01);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('요청은 저장을 끄고 최대 출력을 제한하며, 도구 2턴째에 원본 출력을 그대로 돌려보낸다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = 'tools';
    await r.lab.run('tools');
    const [first, second] = s().requests.filter((q) => q.method === 'POST').map((q) => q.body);
    if (vendor === 'openai') {
      expect(first).toMatchObject({ store: false, stream: true, max_output_tokens: 1024, parallel_tool_calls: false, reasoning: { effort: 'none' } });
      expect(JSON.stringify(second?.input)).toContain('encrypted_content');
      expect(JSON.stringify(second?.input)).toContain('function_call_output');
    } else if (vendor === 'anthropic') {
      expect(first).toMatchObject({ max_tokens: 1024, stream: true, thinking: { type: 'disabled' } });
      expect(s().requests.at(-1)?.headers['anthropic-version']).toBe(ANTHROPIC_VERSION);
      const msgs = second?.messages as Array<{ role: string; content: Array<{ type: string }> }>;
      expect(msgs[1]?.content[0]?.type).toBe('tool_use');
      expect(msgs[2]?.content[0]?.type).toBe('tool_result');
    } else {
      expect(first).toMatchObject({ store: false, stream: true, generation_config: { max_output_tokens: 1024, thinking_level: 'minimal' } });
      const input = second?.input as Array<Record<string, unknown>>;
      expect(input[1]).toMatchObject({ type: 'thought', signature: 'sig-1' });
      expect(input[2]).toMatchObject({ type: 'function_call', id: 'fc1' });
      expect(input[3]).toMatchObject({ type: 'function_result', call_id: 'fc1' });
      expect(s().requests.every((q) => !q.path.includes('key='))).toBe(true);
    }
    await rm(r.dir, { recursive: true, force: true });
  });

  it('도구 루프는 2턴 안에 끝나지 않으면 3번째 요청 없이 실패한다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = 'tools_always';
    const out = await r.lab.run('tools');
    expect(out.ok).toBe(false);
    expect(s().inferenceCount()).toBe(2);
    await rm(r.dir, { recursive: true, force: true });
  });

  it.each<[string, ApiScenario]>([
    ['종료 이벤트 없는 스트림', 'no_terminal'],
    ['스트림 중 오류', 'stream_error'],
  ])('%s 는 성공으로 보지 않는다', async (_n, scenario) => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = scenario;
    const out = await r.lab.run('text');
    expect(out.ok).toBe(false);
    expect(s().inferenceCount()).toBe(1);
    await rm(r.dir, { recursive: true, force: true });
  });

  it.each<[number, unknown]>([
    [429, vendor === 'gemini' ? { error: { code: 'rate_limit_exceeded', message: 'slow' } } : vendor === 'anthropic' ? { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } } : { error: { code: 'rate_limit_exceeded', message: 'slow' } }],
    [500, {}],
  ])('HTTP %i 실패는 1회만 보내고 횟수에 포함한다', async (status, body) => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = { status, body };
    const out = await r.lab.run('text');
    expect(out.ok).toBe(false);
    expect(out.summary).toContain(`HTTP ${status}`);
    expect(s().inferenceCount()).toBe(1);
    expect((await r.budget.status()).requests).toBe(1);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('한도·결제 오류 뒤에는 이후 추론을 막는다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario =
      vendor === 'openai'
        ? { status: 429, body: { error: { code: 'project_spend_limit_exceeded', message: 'limit' } } }
        : vendor === 'anthropic'
          ? { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' } } }
          : { status: 402, body: { error: { code: 'payment_required', message: 'credits' } } };
    expect((await r.lab.run('text')).ok).toBe(false);
    s().scenario = 'text';
    await expect(r.lab.run('text')).rejects.toThrow(/한도·결제 오류/);
    expect(s().inferenceCount()).toBe(1);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('사용량이 없는 응답은 예약 비용을 그대로 둔다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    s().scenario = 'no_usage';
    await r.lab.run('text');
    const st = await r.budget.status();
    expect(st.unsettled).toBe(1);
    expect(st.costUsd).toBeGreaterThan(0.0005);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('호출 상한에 도달하면 전송 없이 차단하고, 재시작 뒤에도 이어진다', async () => {
    const r = await rig(vendor, { limits: { maxRequests: 3, maxCatalogRequests: 10, maxCostUsd: 0.05 } });
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    for (let i = 0; i < 3; i += 1) await r.lab.run('text');
    await expect(r.lab.run('text')).rejects.toThrow(/상한\(3회\)/);
    expect(s().inferenceCount()).toBe(3);
    const again = new ApiBudget(join(r.dir, 'lab', `api-budget.${vendor}.json`), { maxRequests: 3, maxCatalogRequests: 10, maxCostUsd: 0.05 });
    expect((await again.status()).requests).toBe(3);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('금액 상한을 넘을 요청은 전송 전에 차단한다', async () => {
    const r = await rig(vendor, { limits: { maxRequests: 8, maxCatalogRequests: 10, maxCostUsd: 0.0005 } });
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    await expect(r.lab.run('text')).rejects.toThrow(/비용 상한/);
    expect(s().inferenceCount()).toBe(0);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('카운터 파일이 손상되면 요청을 보내지 않는다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(r.dir, 'lab', `api-budget.${vendor}.json`), '{ 손상');
    await expect(r.lab.run('text')).rejects.toThrow(/카운터/);
    expect(s().inferenceCount()).toBe(0);
    await rm(r.dir, { recursive: true, force: true });
  });

  it('카운터 파일에는 횟수·금액·토큰만 있고 키나 본문이 없다', async () => {
    const r = await rig(vendor);
    await r.lab.listModels();
    r.lab.selectModel(MODEL[vendor]);
    await r.lab.run('text');
    const raw = await readFile(join(r.dir, 'lab', `api-budget.${vendor}.json`), 'utf8');
    expect(raw).not.toContain(s().expectedKey);
    expect(raw).not.toContain('OK-M0');
    await rm(r.dir, { recursive: true, force: true });
  });
});

describe('[MOCK] 연결 4개의 공통 계약', () => {
  it('같은 워크플로우가 세 API 연결에서 같은 정규화 결과를 낸다', async () => {
    const results: string[] = [];
    for (const vendor of VENDORS) {
      const r = await rig(vendor);
      await r.lab.listModels();
      r.lab.selectModel(MODEL[vendor]);
      const text = await r.lab.run('text');
      servers[vendor].scenario = 'image';
      const image = await r.lab.run('image');
      servers[vendor].scenario = 'tools';
      const tools = await r.lab.run('tools');
      results.push(JSON.stringify([text.ok, text.summary, image.summary, tools.ok, /72/.test(tools.summary)]));
      await rm(r.dir, { recursive: true, force: true });
    }
    expect(new Set(results).size).toBe(1);
  });

  it('한 연결이 실패해도 다른 연결로 요청이 가지 않는다', async () => {
    const r = await rig('openai');
    await r.lab.listModels();
    r.lab.selectModel('gpt-6-luna');
    servers.openai.scenario = { status: 500, body: {} };
    await r.lab.run('text');
    expect(servers.anthropic.requests).toHaveLength(0);
    expect(servers.gemini.requests).toHaveLength(0);
    await rm(r.dir, { recursive: true, force: true });
  });
});
