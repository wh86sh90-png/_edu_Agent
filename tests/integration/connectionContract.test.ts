import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiLab } from '../../src/main/api/apiLab';
import { AnthropicApiClient, classifyAnthropicApi } from '../../src/main/api/anthropicApiClient';
import { GeminiApiClient, classifyGeminiApi } from '../../src/main/api/geminiApiClient';
import { OpenAiApiClient, classifyOpenAiApi } from '../../src/main/api/openaiApiClient';
import { worstCaseForBody } from '../../src/main/api/requestCost';
import type { ModelClient } from '../../src/main/api/types';
import { LabRunner } from '../../src/main/lab/runner';
import { ResultStore } from '../../src/main/lab/results';
import { ApiBudget } from '../../src/main/net/apiBudget';
import { createApiFetch } from '../../src/main/net/apiFetch';
import { makeHarness, type Harness } from '../helpers/harness';
import { MockApiServer, type Vendor } from '../helpers/mockApiServers';
import { MockOpenAI } from '../helpers/mockOpenAI';

const VENDORS: Vendor[] = ['openai', 'anthropic', 'gemini'];
const MODEL: Record<Vendor, string> = { openai: 'gpt-6-luna', anthropic: 'claude-haiku-5-5', gemini: 'gemini-3.5-flash-lite' };
const apiServers = Object.fromEntries(VENDORS.map((v) => [v, new MockApiServer(v)])) as Record<Vendor, MockApiServer>;
const subscription = new MockOpenAI();

beforeAll(async () => {
  await subscription.start();
  for (const s of Object.values(apiServers)) await s.start();
});
afterAll(async () => {
  await subscription.stop();
  for (const s of Object.values(apiServers)) await s.stop();
});

beforeEach(() => {
  subscription.scenario = 'text';
  subscription.responsesBodies.length = 0;
  subscription.modelsCalls = 0;
  for (const s of Object.values(apiServers)) {
    s.scenario = 'text';
    s.requests.length = 0;
  }
});

interface Normalized {
  text: boolean;
  image: boolean;
  tools: boolean;
}

function normalize(text: string, image: string, toolsOk: boolean, tools: string): Normalized {
  return { text: text.includes('OK-M0'), image: /빨강|빨간|red/i.test(image), tools: toolsOk && /72/.test(tools) };
}

async function apiRig(vendor: Vendor): Promise<{ lab: ApiLab; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'contract-'));
  const budget = new ApiBudget(join(dir, 'lab', `api-budget.${vendor}.json`), { maxRequests: 8, maxCatalogRequests: 10, maxCostUsd: 0.05 });
  const s = apiServers[vendor];
  const classify = vendor === 'openai' ? classifyOpenAiApi : vendor === 'anthropic' ? classifyAnthropicApi : classifyGeminiApi;
  const fetch = createApiFetch({
    vendor,
    allowedRemoteHosts: [],
    isOpen: () => false,
    budget,
    classify,
    worstCaseMicroUsd: (b) => worstCaseForBody(b),
    fetchImpl: (u, i) => globalThis.fetch(u, i),
  });
  const deps = { fetch, budget, loadKey: async () => s.expectedKey };
  const client: ModelClient =
    vendor === 'openai'
      ? new OpenAiApiClient({ ...deps, baseUrl: `${s.baseUrl}/v1` })
      : vendor === 'anthropic'
        ? new AnthropicApiClient({ ...deps, baseUrl: `${s.baseUrl}/v1` })
        : new GeminiApiClient({ ...deps, baseUrl: s.baseUrl });
  return { lab: new ApiLab(client, budget), dir };
}

async function runSubscription(): Promise<Normalized> {
  const h: Harness = await makeHarness(subscription, { countInference: true });
  const results = new ResultStore(join(h.dir, 'results', 'chatgpt.local.json'));
  const runner = new LabRunner({ session: h.provider, inference: h.provider, results, evidence: 'MOCK', processStartedAt: Date.now(), budget: h.budget });
  await runner.signIn();
  await runner.run('models');
  runner.selectModel('mock-model-a');
  const text = await runner.run('text');
  subscription.scenario = 'image_echo';
  const image = await runner.run('image');
  subscription.scenario = 'tool_call';
  const tools = await runner.run('tools');
  await h.cleanup();
  return normalize(text.summary, image.summary, tools.row?.status === 'PASS', tools.summary);
}

async function runApi(vendor: Vendor): Promise<Normalized> {
  const r = await apiRig(vendor);
  await r.lab.listModels();
  r.lab.selectModel(MODEL[vendor]);
  const text = await r.lab.run('text');
  apiServers[vendor].scenario = 'image';
  const image = await r.lab.run('image');
  apiServers[vendor].scenario = 'tools';
  const tools = await r.lab.run('tools');
  await rm(r.dir, { recursive: true, force: true });
  return normalize(text.summary, image.summary, tools.ok, tools.summary);
}

describe('[MOCK] 연결 4개의 공통 계약', () => {
  it('인증 방식이 달라도 같은 워크플로우가 같은 정규화 결과를 낸다', async () => {
    const results = [await runSubscription(), await runApi('openai'), await runApi('anthropic'), await runApi('gemini')];
    expect(results).toEqual([
      { text: true, image: true, tools: true },
      { text: true, image: true, tools: true },
      { text: true, image: true, tools: true },
      { text: true, image: true, tools: true },
    ]);
  });

  it('구독 연결이 실패해도 API 연결로 요청이 가지 않는다', async () => {
    const h = await makeHarness(subscription, { countInference: true });
    const results = new ResultStore(join(h.dir, 'results', 'chatgpt.local.json'));
    const runner = new LabRunner({ session: h.provider, inference: h.provider, results, evidence: 'MOCK', processStartedAt: Date.now(), budget: h.budget });
    await runner.signIn();
    await runner.run('models');
    runner.selectModel('mock-model-a');
    subscription.scenario = { status: 500, body: {} };
    const out = await runner.run('text');
    expect(out.row?.status).toBe('FAIL');
    expect(subscription.responsesBodies).toHaveLength(1);
    for (const vendor of VENDORS) expect(apiServers[vendor].requests).toHaveLength(0);
    await h.cleanup();
  });

  it('API 연결이 실패해도 구독 연결과 다른 API 연결로 요청이 가지 않는다', async () => {
    const before = subscription.responsesBodies.length;
    const r = await apiRig('openai');
    await r.lab.listModels();
    r.lab.selectModel('gpt-6-luna');
    apiServers.openai.scenario = { status: 500, body: {} };
    const out = await r.lab.run('text');
    expect(out.ok).toBe(false);
    expect(apiServers.openai.inferenceCount()).toBe(1);
    expect(apiServers.anthropic.requests).toHaveLength(0);
    expect(apiServers.gemini.requests).toHaveLength(0);
    expect(subscription.responsesBodies).toHaveLength(before);
    await rm(r.dir, { recursive: true, force: true });
  });
});
