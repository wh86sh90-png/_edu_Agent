import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelClient } from '../api/types';
import { BrowserEngine, loginFailureMessage } from '../browser/engine';
import { loginApprovalFingerprint } from '../browser/policy';
import { BrowserEngineError } from '../browser/types';
import { MockLms, newScenarioToken } from '../../mock-lms/server';
import { AgentEngine, DEFAULT_AGENT_LIMITS, type AgentLimits } from './engine';
import { LmsCredentialStore, type LmsCredentials } from './credentials';
import { HistoryStore, type TaskGoal, type TaskRecord } from './history';
import { SCENARIOS, type ScenarioId } from './scenarios';
import { ScriptedModelClient } from './scriptedModel';
import { isApiVendorAllowed } from '../live/apiGate';
import type { SecureStore } from '../security/secureStore';
import type { AgentApiUsageView, AgentEnv, AgentStatusView, CredentialPrecheck } from '../../shared/agentIpc';

const REREGISTER_GUIDE = 'Test Lab 의 M1 브라우저 에이전트 화면에서 모의 LMS 가상 아이디와 가상 비밀번호를 다시 입력하고 [자격증명 저장]을 누른 뒤 시험을 다시 실행하세요.';

function credentialFingerprint(c: LmsCredentials): string {
  return createHash('sha256').update(JSON.stringify([c.userId, c.password])).digest('hex');
}

const LIVE_REASON = '실제 OpenAI API 호출은 비용·요청 수 보고 후 별도 승인 전까지 사용할 수 없습니다.';

/** M1 실제 모델 실행을 여는 별도 승인 표시. M0 API 게이트와 함께 열려야 한다. 기본값은 닫힘. */
export const M1_LIVE_ENV = 'AI_LAB_ALLOW_M1_LIVE';
export const M1_LIVE_VALUE = 'USER_APPROVED_COST';

export function isM1LiveAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[M1_LIVE_ENV] === M1_LIVE_VALUE;
}

function clampLimits(raw: Partial<AgentLimits>): AgentLimits {
  const n = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : d);
  return {
    maxModelCalls: n(raw.maxModelCalls, DEFAULT_AGENT_LIMITS.maxModelCalls, 1, 100),
    maxToolCalls: n(raw.maxToolCalls, DEFAULT_AGENT_LIMITS.maxToolCalls, 1, 200),
    taskTimeoutMs: n(raw.taskTimeoutMs, DEFAULT_AGENT_LIMITS.taskTimeoutMs, 10_000, 30 * 60_000),
    toolTimeoutMs: n(raw.toolTimeoutMs, DEFAULT_AGENT_LIMITS.toolTimeoutMs, 1_000, 60_000),
    maxConsecutiveFailures: n(raw.maxConsecutiveFailures, DEFAULT_AGENT_LIMITS.maxConsecutiveFailures, 1, 20),
  };
}

export interface LiveModelBinding {
  /** 비용 승인과 게이트가 모두 열린 경우에만 true. 키를 읽기 전에 확인한다. */
  allowed: () => boolean;
  client: () => ModelClient;
  model: string;
  /** M1 세션 누적 호출·토큰·추정 비용. 키 값은 읽지 않는다. */
  budget?: () => Promise<AgentApiUsageView>;
}

/** 앱 조립: 모의 LMS, 브라우저, 에이전트. 시나리오 토큰과 자격증명은 렌더러에 넘기지 않는다. */
export class AgentRuntime {
  private lms: MockLms | null = null;
  private engine: BrowserEngine | null = null;
  private agent: AgentEngine | null = null;
  private history: HistoryStore | null = null;
  private limits: AgentLimits = { ...DEFAULT_AGENT_LIMITS };
  private starting = false;
  private precheckEngine: BrowserEngine | null = null;
  private verifiedCredentials: { fingerprint: string; at: number } | null = null;
  private stopped = false;
  readonly credentials: LmsCredentialStore;

  constructor(
    private readonly userData: string,
    store: SecureStore,
    private readonly live?: LiveModelBinding,
  ) {
    this.credentials = new LmsCredentialStore(store);
  }

  async start(): Promise<void> {
    this.stopped = false;
    const token = newScenarioToken();
    this.lms = new MockLms({ dataFile: join(this.userData, 'mock-lms', 'data.json'), scenarioToken: token });
    await this.lms.start();
    try {
      const saved = JSON.parse(await readFile(join(this.userData, 'agent', 'limits.json'), 'utf8')) as Partial<AgentLimits>;
      this.limits = clampLimits(saved);
    } catch {
      this.limits = { ...DEFAULT_AGENT_LIMITS };
    }
    this.history = new HistoryStore(join(this.userData, 'agent'));
    await this.history.load();
    this.engine = new BrowserEngine({
      allowedOrigin: this.lms.origin,
      downloadDir: join(this.userData, 'agent', 'downloads'),
      headless: false,
      actionTimeoutMs: this.limits.toolTimeoutMs,
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.precheckEngine?.close().catch(() => undefined);
    await this.agent?.stop().catch(() => undefined);
    await this.engine?.close().catch(() => undefined);
    await this.lms?.stop().catch(() => undefined);
  }

  private busy(): boolean {
    return this.starting || (this.agent?.isRunning() ?? false);
  }

  private assertIdle(): void {
    if (this.busy()) throw new Error('이미 실행 중인 작업이 있습니다');
  }

  async env(): Promise<AgentEnv> {
    const liveOpen = this.live?.allowed() === true;
    return {
      lmsOrigin: this.lms?.origin ?? '',
      credentialsSaved: await this.credentials.saved().catch(() => false),
      limits: { ...this.limits },
      liveModelAllowed: liveOpen,
      m1LiveAllowed: isM1LiveAllowed(),
      apiGateOpen: isApiVendorAllowed('openai'),
      liveModelReason: liveOpen ? '실제 모델 실행이 승인되어 있습니다. 키 값은 화면에 표시하지 않습니다.' : LIVE_REASON,
      scenarios: Object.values(SCENARIOS).map((s) => ({ id: s.id, title: s.title })),
    };
  }

  async saveCredentials(userId: unknown, password: unknown): Promise<void> {
    if (typeof userId !== 'string' || typeof password !== 'string' || userId.length < 1 || userId.length > 40 || password.length < 1 || password.length > 80) {
      throw new Error('자격증명 형식이 올바르지 않습니다');
    }
    this.verifiedCredentials = null;
    await this.credentials.save({ userId, password });
    this.verifiedCredentials = null;
  }

  /** 통합 시험이 시나리오를 시작하기 전에 호출한다. 저장된 자격증명은 변경하지 않는다. */
  async precheckCredentials(): Promise<CredentialPrecheck> {
    this.assertIdle();
    this.starting = true;
    try {
      this.verifiedCredentials = null;
      return await this.runCredentialPrecheck(true);
    } finally {
      this.starting = false;
    }
  }

  /** 본 시험과 분리된 브라우저에서 모의 LMS 로그인만 확인한다. 모델 API 는 호출하지 않는다. */
  private async runCredentialPrecheck(remember: boolean): Promise<CredentialPrecheck> {
    const fail = (reason: CredentialPrecheck['reason'], detail: string): CredentialPrecheck => ({
      ok: false,
      reason,
      message: `가상 계정 로그인 사전 검증 실패: ${detail}. 모델을 호출하지 않고 중단합니다. ${REREGISTER_GUIDE}`,
    });
    let creds: LmsCredentials | null;
    try {
      creds = await this.credentials.load();
    } catch {
      return fail('missing', '저장된 가상 계정을 읽지 못했습니다');
    }
    if (!creds) return fail('missing', '저장된 모의 LMS 가상 계정이 없습니다');
    if (creds.userId !== 'EMP-0001') return fail('credentials', '로그인 실패: 자격증명 오류 (저장된 계정이 모의 LMS 기준 계정 EMP-0001 과 다릅니다)');
    if (!this.lms) return fail('error', '모의 LMS 가 준비되지 않았습니다');

    const origin = new URL(this.lms.origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') return fail('error', '모의 LMS 가 루프백에서 실행되지 않았습니다');

    const check = new BrowserEngine({
      allowedOrigin: this.lms.origin,
      downloadDir: join(this.userData, 'agent', 'downloads'),
      headless: true,
      actionTimeoutMs: this.limits.toolTimeoutMs,
    });
    this.precheckEngine = check;
    let result: CredentialPrecheck;
    try {
      await check.launch();
      if (this.stopped) throw new Error('앱이 종료되었습니다');
      await check.navigate('/login');
      // 이 허가는 사전 검증 전용 브라우저에만 적용된다. 본 시험의 로그인 승인은 별도로 받는다.
      check.grantStateChange(loginApprovalFingerprint(check.currentUrl()));
      const login = await check.loginWith(creds);
      if (!login.ok) {
        result = fail(login.reason, loginFailureMessage(login));
      } else {
        await check.navigate('/logout');
        result = { ok: true, reason: 'ok', message: '가상 계정 로그인 사전 검증 성공 (별도 브라우저 세션, 모델 호출 없음)' };
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (/시간 초과/.test(message)) result = fail('timeout', '로그인 시간 초과');
      else if (e instanceof BrowserEngineError) result = fail('error', e.message);
      else result = fail('error', '사전 검증 브라우저를 실행하거나 완료하지 못했습니다');
    } finally {
      await check.close().catch(() => undefined);
      this.precheckEngine = null;
    }
    if (this.stopped) return fail('error', '앱이 종료되었습니다');
    if (result.ok) {
      const current = await this.credentials.load().catch(() => null);
      if (!current || credentialFingerprint(current) !== credentialFingerprint(creds)) {
        return fail('credentials', '사전 검증 중 저장된 가상 계정이 변경되었습니다');
      }
      if (remember) this.verifiedCredentials = { fingerprint: credentialFingerprint(creds), at: Date.now() };
    }
    return result;
  }

  /** 실제 모델 클라이언트를 만들기 전에 호출한다. */
  private async requireCredentialPrecheck(): Promise<void> {
    const previous = this.verifiedCredentials;
    this.verifiedCredentials = null;
    if (previous && Date.now() - previous.at < 60_000) {
      const current = await this.credentials.load().catch(() => null);
      if (current && credentialFingerprint(current) === previous.fingerprint) return;
    }
    const result = await this.runCredentialPrecheck(false);
    if (!result.ok) throw new Error(result.message);
  }

  async setLimits(raw: Partial<AgentLimits>): Promise<AgentLimits> {
    this.limits = clampLimits(raw);
    await mkdir(join(this.userData, 'agent'), { recursive: true });
    await writeFile(join(this.userData, 'agent', 'limits.json'), JSON.stringify(this.limits), { mode: 0o600 });
    return { ...this.limits };
  }

  private attach(client: ModelClient, model: string): AgentEngine {
    if (!this.engine || !this.history) throw new Error('에이전트가 준비되지 않았습니다');
    this.agent = new AgentEngine({
      client,
      model,
      engine: this.engine,
      credentials: this.credentials,
      history: this.history,
      limits: this.limits,
    });
    return this.agent;
  }

  async startMock(id: unknown): Promise<void> {
    this.assertIdle();
    // 자격증명 조회는 비동기다. 조회 전에 잠가야 두 시작 요청이 동시에 통과하지 않는다.
    this.starting = true;
    try {
      if (id !== 'A' && id !== 'B' && id !== 'C' && id !== 'D' && id !== 'E') throw new Error('알 수 없는 시나리오');
      if (!this.lms || !this.engine || !this.history) throw new Error('에이전트가 준비되지 않았습니다');
      if (!(await this.credentials.saved())) throw new Error('가상 계정 자격증명을 먼저 저장하세요');
      const scenario = SCENARIOS[id as ScenarioId];
      // 통합 시험 D 는 신청 승인 대기 중 제어권을 인수한다. 반환 후 새 화면에서 한 번 다시 진행한다.
      const retry = id === 'D' && process.env.AI_LAB_M1_MOCK_CONTROL === '1' ? { from: 3, after: 6 } : undefined;
      // MOCK 전용 회귀 시험: 승인 요청 없이 모델이 종료한 LIVE D를 재현한다.
      const earlyExit = id === 'D' && process.env.AI_LAB_M1_MOCK_CONTROL === 'early-exit';
      const steps = earlyExit
        ? [
            ...scenario.steps.slice(0, 5),
            { calls: [{ name: 'query', arguments: { role: 'button', name: '수강 신청' } }] },
            { text: 'C-101 상세 화면을 확인했습니다. 수강 신청 승인을 요청합니다.' },
          ]
        : scenario.steps;
      const agent = this.attach(new ScriptedModelClient(steps, retry), 'scripted-mock');
      await agent.start(scenario.request, scenario.goal, scenario.id);
    } finally {
      this.starting = false;
    }
  }

  /**
   * 실제 OpenAI 모델 실행. 도구 순서를 재생하지 않고 모델이 화면을 보고 도구를 고른다.
   * 승인 표시가 없으면 클라이언트를 만들지 않고 키도 읽지 않는다.
   */
  async startLive(request: unknown, goal: unknown): Promise<void> {
    this.assertIdle();
    // 자격증명 조회 전에 잠근다. 승인 게이트가 닫혀 있으면 키를 읽기 전에 거부한다.
    this.starting = true;
    try {
      if (!this.live?.allowed()) throw new Error(LIVE_REASON);
      if (typeof request !== 'string') throw new Error('요청은 문자열이어야 합니다');
      const parsed = parseGoal(goal);
      await this.requireCredentialPrecheck();
      if (this.stopped) throw new Error('앱이 종료되어 실제 모델을 실행하지 않습니다');
      if (!this.live.allowed()) throw new Error(LIVE_REASON);
      const agent = this.attach(this.live.client(), this.live.model);
      await agent.start(request, parsed);
    } finally {
      this.starting = false;
    }
  }

  recovering(): TaskRecord[] {
    return this.history?.all().filter((t) => t.status === 'RECOVERING') ?? [];
  }

  async resumeRecovered(taskId: unknown): Promise<void> {
    this.assertIdle();
    if (typeof taskId !== 'string') throw new Error('작업 ID 가 올바르지 않습니다');
    const t = this.history?.get(taskId);
    if (!t || t.status !== 'RECOVERING') throw new Error('복구 대기 중인 작업이 아닙니다');
    this.starting = true;
    try {
      let agent: AgentEngine;
      if (t.scenarioId && t.scenarioId in SCENARIOS) {
        const scenario = SCENARIOS[t.scenarioId as ScenarioId];
        agent = this.attach(new ScriptedModelClient(scenario.steps), 'scripted-mock');
      } else if (this.live?.allowed()) {
        await this.requireCredentialPrecheck();
        if (this.stopped || !this.live.allowed()) throw new Error(LIVE_REASON);
        agent = this.attach(this.live.client(), this.live.model);
      } else {
        throw new Error('실제 모델 작업은 비용 승인 후에만 복구 재개할 수 있습니다');
      }
      await agent.resumeRecovered(taskId);
    } finally {
      this.starting = false;
    }
  }

  async pause(): Promise<void> {
    await this.agent?.pause();
  }
  resume(): void {
    this.agent?.resume();
  }
  async stopTask(): Promise<void> {
    await this.agent?.stop();
  }
  async takeOver(): Promise<void> {
    await this.agent?.takeOver();
  }
  async release(): Promise<void> {
    await this.agent?.releaseControl();
  }
  decide(id: unknown, approved: unknown): boolean {
    if (typeof id !== 'string' || typeof approved !== 'boolean') return false;
    return this.agent?.decide(id, approved) ?? false;
  }

  async status(): Promise<AgentStatusView> {
    const s = this.agent?.status() ?? { task: null, pendingApproval: null, browser: this.engine?.getState() ?? 'closed', downloads: [] };
    const events = s.task && this.history ? await this.history.events(s.task.id) : [];
    return {
      task: s.task,
      pendingApproval: s.pendingApproval ? { id: s.pendingApproval.id, tool: s.pendingApproval.tool, subject: { target: s.pendingApproval.subject.target, action: s.pendingApproval.subject.action }, requestedAt: s.pendingApproval.requestedAt } : null,
      browser: s.browser,
      downloads: s.downloads.map((d) => ({ fileName: d.fileName, bytes: d.bytes, isPdf: d.isPdf, courseId: d.courseId })),
      events: events.map((e) => ({ at: e.at, type: e.type, summary: e.summary })),
      recovering: this.recovering().map((t) => ({ id: t.id, request: t.request, status: t.status, ...(t.note ? { note: t.note } : {}) })),
      busy: this.busy(),
      apiUsage: await this.apiUsage(),
    };
  }

  private async apiUsage(): Promise<AgentApiUsageView> {
    if (!this.live?.budget) {
      return { requests: 0, maxRequests: 120, inputTokens: 0, outputTokens: 0, costUsd: 0, maxCostUsd: 0.2, readable: true };
    }
    try {
      return await this.live.budget();
    } catch {
      return { requests: 0, maxRequests: 120, inputTokens: 0, outputTokens: 0, costUsd: 0, maxCostUsd: 0.2, readable: false };
    }
  }
}

function parseGoal(raw: unknown): TaskGoal {
  if (typeof raw !== 'object' || raw === null) throw new Error('업무 목표가 없습니다');
  const g = raw as { kind?: unknown; courseId?: unknown; courseTitle?: unknown };
  if (g.kind === 'none') return { kind: 'none' };
  if ((g.kind === 'enroll' || g.kind === 'progress' || g.kind === 'certificate') && typeof g.courseId === 'string' && /^[A-Z]-\d{3}$/.test(g.courseId) && typeof g.courseTitle === 'string' && g.courseTitle.length > 0 && g.courseTitle.length <= 80) {
    return { kind: g.kind, courseId: g.courseId, courseTitle: g.courseTitle };
  }
  throw new Error('업무 목표는 과정 ID 와 과정명이 필요합니다');
}
