import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentRuntime } from '../../src/main/agent/runtime';
import { SCENARIOS } from '../../src/main/agent/scenarios';
import { ScriptedModelClient } from '../../src/main/agent/scriptedModel';
import { BrowserEngine } from '../../src/main/browser/engine';
import { loginApprovalFingerprint } from '../../src/main/browser/policy';
import { SecureStore } from '../../src/main/security/secureStore';
import { MockLms, ScenarioClient, newScenarioToken } from '../../src/mock-lms/server';
import { persistedTaskDetails, redactReport, scenarioDetails } from '../../scripts/m1-integration-plan.mjs';
import { FakeEncryptor } from '../helpers/harness';

const VALID = { userId: 'EMP-0001', password: 'mock-lms-pass-0001' };
const GOAL = { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' };

let dir: string;
let lms: MockLms;
let sc: ScenarioClient;
let engine: BrowserEngine;
let runtime: AgentRuntime | null = null;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'login-precheck-'));
  const token = newScenarioToken();
  lms = new MockLms({ dataFile: join(dir, 'lms.json'), scenarioToken: token });
  await lms.start();
  sc = new ScenarioClient(lms.scenarioPort, token);
  engine = new BrowserEngine({ allowedOrigin: lms.origin, downloadDir: join(dir, 'dl'), headless: true, actionTimeoutMs: 4_000 });
});

afterEach(async () => {
  await engine.close().catch(() => undefined);
  await lms.stop();
  await runtime?.stop().catch(() => undefined);
  runtime = null;
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

type Handler = (req: IncomingMessage, res: ServerResponse) => boolean;

/** 시험용 모의 LMS 의 특정 요청에만 다른 응답을 준다. */
function intercept(handler: Handler): void {
  const server = (lms as unknown as { business: Server }).business;
  const listeners = server.listeners('request') as Array<(req: IncomingMessage, res: ServerResponse) => void>;
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    if (handler(req, res)) return;
    for (const l of listeners) l.call(server, req, res);
  });
}

async function login(creds = VALID) {
  if (engine.getState() === 'closed') await engine.launch();
  await engine.navigate('/login');
  engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
  return engine.loginWith(creds);
}

describe('로그인 응답과 페이지 전환', () => {
  it('정상 가상 계정은 로그인하고 세션을 확인한다', async () => {
    expect(await login()).toEqual({ ok: true, reason: 'ok' });
    expect(engine.currentUrl()).toBe(`${lms.origin}/courses`);
    expect(await engine.hasSession()).toBe(true);
  });

  it('잘못된 비밀번호와 잘못된 아이디는 자격증명 오류로 구분한다', async () => {
    expect(await login({ userId: 'EMP-0001', password: 'wrong-password' })).toEqual({ ok: false, reason: 'credentials' });
    expect(await engine.hasSession()).toBe(false);
    expect(await login({ userId: 'EMP-9999', password: VALID.password })).toEqual({ ok: false, reason: 'credentials' });
    expect((await sc.state()).sessions).toBe(0);
  });

  it('로그인 응답이 지연되어도 전환이 끝날 때까지 기다려 성공으로 판정한다', async () => {
    await engine.launch();
    await engine.navigate('/login');
    await sc.flags({ latencyMs: 700 });
    const started = Date.now();
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    expect(await engine.loginWith(VALID)).toEqual({ ok: true, reason: 'ok' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_400);
    expect(engine.currentUrl()).toBe(`${lms.origin}/courses`);
  });

  it('지연된 잘못된 로그인도 자격증명 오류로 판정한다', async () => {
    await engine.launch();
    await engine.navigate('/login');
    await sc.flags({ latencyMs: 500 });
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    expect(await engine.loginWith({ ...VALID, password: 'wrong-password' })).toEqual({ ok: false, reason: 'credentials' });
  });

  it('로그인 성공 응답 뒤 이동 대상이 실패하면 페이지 전환 오류로 구분한다', async () => {
    await engine.launch();
    await engine.navigate('/login');
    await sc.flags({ failNextRequests: 1 });
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    const r = await engine.loginWith(VALID);
    expect(r).toMatchObject({ ok: false, reason: 'navigation' });
    expect(JSON.stringify(r)).toContain('503');
  });

  it('로그인 서버 오류는 자격증명 오류로 판정하지 않는다', async () => {
    intercept((req, res) => {
      if (req.method !== 'POST' || req.url !== '/login') return false;
      res.writeHead(503, { 'content-type': 'text/html' });
      res.end('<p>temporary failure</p>');
      return true;
    });
    const r = await login();
    expect(r).toMatchObject({ ok: false, reason: 'navigation' });
  });

  it('로그인 후 세션이 없으면 세션 확인 실패로 구분한다', async () => {
    intercept((req, res) => {
      if (req.method !== 'POST' || req.url !== '/login') return false;
      res.writeHead(302, { location: '/courses' });
      res.end();
      return true;
    });
    const r = await login();
    expect(r).toMatchObject({ ok: false, reason: 'session' });
  });

  it('이동 대상은 열렸지만 서버 세션이 만료되면 세션 확인 실패로 구분한다', async () => {
    intercept((req) => {
      if (req.method === 'GET' && req.url === '/my') (lms as unknown as { sessions: Map<string, unknown> }).sessions.clear();
      return false;
    });
    const r = await login();
    expect(r).toMatchObject({ ok: false, reason: 'session' });
  });
});

async function openRuntime(creds: { userId: string; password: string } | null) {
  const rtDir = join(dir, 'runtime');
  const store = new SecureStore(join(rtDir, 'creds'), new FakeEncryptor());
  const model = new ScriptedModelClient(SCENARIOS.A.steps);
  let clients = 0;
  const rt = new AgentRuntime(rtDir, store, {
    allowed: () => true,
    model: 'scripted-mock',
    client: () => {
      clients += 1;
      return model;
    },
  });
  runtime = rt;
  await rt.start();
  if (creds) await rt.saveCredentials(creds.userId, creds.password);
  return { rt, rtDir, model, clients: () => clients };
}

describe('실제 모델 호출 전 가상 계정 사전 검증', () => {
  it('저장된 잘못된 계정이면 모델 클라이언트를 만들지 않고 재등록을 안내한다', async () => {
    const t = await openRuntime({ userId: 'EMP-0001', password: 'wrong-password' });
    const check = await t.rt.precheckCredentials();
    expect(check).toMatchObject({ ok: false, reason: 'credentials' });
    expect(check.message).toContain('자격증명 저장');
    expect(JSON.stringify(check)).not.toContain('wrong-password');

    await expect(t.rt.startLive(SCENARIOS.A.request, GOAL)).rejects.toThrow(/사전 검증 실패.*자격증명 오류/);
    expect(t.clients()).toBe(0);
    expect(t.model.calls).toBe(0);
    expect((await t.rt.status()).task).toBeNull();
    expect(await t.rt.credentials.load()).toEqual({ userId: 'EMP-0001', password: 'wrong-password' });
  });

  it('저장된 계정이 없으면 모델을 호출하지 않고 중단한다', async () => {
    const t = await openRuntime(null);
    expect(await t.rt.precheckCredentials()).toMatchObject({ ok: false, reason: 'missing' });
    await expect(t.rt.startLive(SCENARIOS.A.request, GOAL)).rejects.toThrow(/사전 검증 실패/);
    expect(t.clients()).toBe(0);
  });

  it('정상 계정은 별도 세션에서 검증하고 본 시험은 다시 로그인 승인을 요청한다', async () => {
    const t = await openRuntime(VALID);
    const historyDir = join(t.rtDir, 'agent');
    const check = await t.rt.precheckCredentials();
    expect(check).toMatchObject({ ok: true, reason: 'ok' });
    expect(t.clients()).toBe(0);
    const before = await t.rt.status();
    expect(before.browser).toBe('closed');
    expect(before.task).toBeNull();
    const internal = t.rt as unknown as { lms: MockLms; engine: BrowserEngine };
    expect((internal.lms as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
    expect(internal.engine.getState()).toBe('closed');

    // CI 의 npm test 는 화면 없이 실행되므로 본 시험 브라우저만 헤드리스로 바꾼다.
    internal.engine = new BrowserEngine({
      allowedOrigin: internal.lms.origin,
      downloadDir: join(t.rtDir, 'agent', 'downloads'),
      headless: true,
      actionTimeoutMs: 10_000,
    });
    await t.rt.startLive(SCENARIOS.A.request, GOAL);
    const deadline = Date.now() + 20_000;
    let status = await t.rt.status();
    while (!status.pendingApproval && Date.now() < deadline) {
      if (status.task && ['FAILED', 'STOPPED', 'SUCCEEDED', 'BUDGET_EXHAUSTED'].includes(status.task.status)) break;
      await new Promise((r) => setTimeout(r, 50));
      status = await t.rt.status();
    }
    expect(status.pendingApproval?.subject, JSON.stringify({ task: status.task, events: status.events })).toEqual({ target: '모의 LMS 가상 계정', action: '로그인' });
    expect(t.clients()).toBe(1);
    expect((internal.lms as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
    expect(internal.engine.currentUrl()).toBe(`${internal.lms.origin}/login`);
    await expect(readFile(join(historyDir, 'history.jsonl'), 'utf8')).resolves.not.toContain(VALID.password);
  });

  it('사전 검증 뒤 자격증명을 바꾸면 모델 호출 전에 다시 검증한다', async () => {
    const t = await openRuntime(VALID);
    expect((await t.rt.precheckCredentials()).ok).toBe(true);
    await t.rt.saveCredentials('EMP-0001', 'wrong-password');
    await expect(t.rt.startLive(SCENARIOS.A.request, GOAL)).rejects.toThrow(/사전 검증 실패/);
    expect(t.clients()).toBe(0);
  });

  it('사전 검증 중 로그인 응답이 지연되어도 성공한다', async () => {
    const t = await openRuntime(VALID);
    const internal = t.rt as unknown as { lms: MockLms };
    const server = (internal.lms as unknown as { business: Server }).business;
    const listeners = server.listeners('request') as Array<(req: IncomingMessage, res: ServerResponse) => void>;
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      const run = () => {
        for (const l of listeners) l.call(server, req, res);
      };
      if (req.method === 'POST' && req.url === '/login') setTimeout(run, 800);
      else run();
    });
    expect(await t.rt.precheckCredentials()).toMatchObject({ ok: true, reason: 'ok' });
    expect(t.clients()).toBe(0);
  });

  it('사전 검증 시간이 초과되면 자격증명 오류와 구분하고 모델을 호출하지 않는다', async () => {
    const t = await openRuntime(VALID);
    await t.rt.setLimits({ toolTimeoutMs: 1_000 });
    const internal = t.rt as unknown as { lms: MockLms };
    const server = (internal.lms as unknown as { business: Server }).business;
    const listeners = server.listeners('request') as Array<(req: IncomingMessage, res: ServerResponse) => void>;
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      const run = () => {
        for (const l of listeners) l.call(server, req, res);
      };
      if (req.method === 'POST' && req.url === '/login') setTimeout(run, 1_800);
      else run();
    });
    const check = await t.rt.precheckCredentials();
    expect(check).toMatchObject({ ok: false, reason: 'timeout' });
    expect(t.clients()).toBe(0);
  });
});

describe('실패 보고서 기록', () => {
  it('이번 작업의 전체 실행 기록과 판정 근거를 남기고 비밀값은 지운다', () => {
    const tasks = [
      { id: 'old', createdAt: '2026-12-27T00:00:00Z', status: 'SUCCEEDED' },
      {
        id: 'new',
        createdAt: '2026-12-27T01:00:00Z',
        status: 'FAILED',
        modelCalls: 3,
        toolCalls: 3,
        verdict: { ok: false, evidence: '로그인 실패: 자격증명 오류' },
        note: '실패',
      },
    ];
    const events = [
      { at: 'a', taskId: 'old', type: 'tool', summary: '이전 작업' },
      { at: 'b', taskId: 'new', type: 'approval', summary: '승인: 로그인 / 대상 모의 LMS 가상 계정' },
      { at: 'c', taskId: 'new', type: 'tool', summary: '로그인 실패: 자격증명 오류' },
    ];
    const persisted = persistedTaskDetails(tasks, events, ['old']);
    const details = scenarioDetails('A', { id: 'A' }, persisted, {
      users: [{ id: 'EMP-0001', password: 'custom-secret-value' }],
      enrollments: [{ userId: 'EMP-0001', courseId: 'C-102', progress: 40, completed: false }],
    });
    expect(details).toMatchObject({
      taskId: 'new',
      status: 'FAILED',
      verdict: '미확인 로그인 실패: 자격증명 오류',
      modelCalls: 3,
      lms: { readable: true, courseId: 'C-101', enrolled: false },
    });
    expect(details.events).toEqual(['승인: 로그인 / 대상 모의 LMS 가상 계정', '로그인 실패: 자격증명 오류']);
    const redacted = redactReport({ details, error: 'mock-lms-pass-0001 custom-secret-value sk-abcdefghijklmnopqrstuvwxyz' }, ['custom-secret-value']);
    const text = JSON.stringify(redacted);
    expect(text).not.toContain('mock-lms-pass-0001');
    expect(text).not.toContain('custom-secret-value');
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
  });
});
