import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserEngine } from '../browser/engine';
import { MockLms, newScenarioToken } from '../../mock-lms/server';
import { AgentEngine, DEFAULT_AGENT_LIMITS, type AgentLimits } from './engine';
import { LmsCredentialStore } from './credentials';
import { HistoryStore } from './history';
import { SCENARIOS, type ScenarioId } from './scenarios';
import { ScriptedModelClient } from './scriptedModel';
import type { SecureStore } from '../security/secureStore';
import type { AgentEnv, AgentStatusView } from '../../shared/agentIpc';

const LIVE_REASON = '실제 OpenAI API 호출은 비용·요청 수 보고 후 별도 승인 전까지 사용할 수 없습니다.';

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

/** 앱 조립: 모의 LMS, 브라우저, 에이전트. 시나리오 토큰과 자격증명은 렌더러에 넘기지 않는다. */
export class AgentRuntime {
  private lms: MockLms | null = null;
  private engine: BrowserEngine | null = null;
  private agent: AgentEngine | null = null;
  private history: HistoryStore | null = null;
  private limits: AgentLimits = { ...DEFAULT_AGENT_LIMITS };
  readonly credentials: LmsCredentialStore;

  constructor(
    private readonly userData: string,
    store: SecureStore,
  ) {
    this.credentials = new LmsCredentialStore(store);
  }

  async start(): Promise<void> {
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
    await this.agent?.stop().catch(() => undefined);
    await this.engine?.close().catch(() => undefined);
    await this.lms?.stop().catch(() => undefined);
  }

  async env(): Promise<AgentEnv> {
    return {
      lmsOrigin: this.lms?.origin ?? '',
      credentialsSaved: await this.credentials.saved().catch(() => false),
      limits: { ...this.limits },
      liveModelAllowed: false,
      liveModelReason: LIVE_REASON,
      scenarios: Object.values(SCENARIOS).map((s) => ({ id: s.id, title: s.title })),
    };
  }

  async saveCredentials(userId: unknown, password: unknown): Promise<void> {
    if (typeof userId !== 'string' || typeof password !== 'string' || userId.length < 1 || userId.length > 40 || password.length < 1 || password.length > 80) {
      throw new Error('자격증명 형식이 올바르지 않습니다');
    }
    await this.credentials.save({ userId, password });
  }

  async setLimits(raw: Partial<AgentLimits>): Promise<AgentLimits> {
    this.limits = clampLimits(raw);
    await mkdir(join(this.userData, 'agent'), { recursive: true });
    await writeFile(join(this.userData, 'agent', 'limits.json'), JSON.stringify(this.limits), { mode: 0o600 });
    return { ...this.limits };
  }

  async startMock(id: unknown): Promise<void> {
    if (id !== 'A' && id !== 'B' && id !== 'C' && id !== 'D' && id !== 'E') throw new Error('알 수 없는 시나리오');
    if (!this.lms || !this.engine || !this.history) throw new Error('에이전트가 준비되지 않았습니다');
    if (!(await this.credentials.saved())) throw new Error('가상 계정 자격증명을 먼저 저장하세요');
    const scenario = SCENARIOS[id as ScenarioId];
    const model = new ScriptedModelClient(scenario.steps);
    this.agent = new AgentEngine({
      client: model,
      model: 'scripted-mock',
      engine: this.engine,
      credentials: this.credentials,
      history: this.history,
      limits: this.limits,
    });
    await this.agent.start(scenario.request, scenario.goal);
  }

  startLive(): never {
    throw new Error(LIVE_REASON);
  }

  pause(): void {
    this.agent?.pause();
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
      downloads: s.downloads.map((d) => ({ fileName: d.fileName, bytes: d.bytes, isPdf: d.isPdf })),
      events: events.map((e) => ({ at: e.at, type: e.type, summary: e.summary })),
    };
  }
}
