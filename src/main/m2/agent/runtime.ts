import type { ModelClient } from '../../api/types';
import type { EducationAgentAnswer, EducationAgentStatusView } from '../../../shared/m2AgentIpc';
import type { M2AppBrowserRuntime } from '../browser/appRuntime';
import type { EducationService } from '../service';
import { M2_LIVE_MAX_OUTPUT_TOKENS } from '../budget';
import { assertM2PaidPath, isFirstLiveScenario, scenarioLimits } from '../livePlan';
import { M2EducationAgentEngine } from './engine';
import type { M2LiveModelBinding } from './live';
import { M2EducationMockModel } from './mockModel';

/** 창마다 자연어 조회 작업을 둔다. 기본은 모의 모델이고, 유료 모델은 게이트가 열린 뒤에만 만든다. */
export class M2EducationAgentRuntime {
  private readonly engines = new Map<number, M2EducationAgentEngine>();
  private readonly models = new Map<number, M2EducationMockModel>();

  constructor(
    private readonly service: EducationService,
    private readonly browser: M2AppBrowserRuntime,
    private readonly live?: M2LiveModelBinding,
    private readonly limits?: { maxModelCalls: number; maxToolCalls: number },
    private readonly paidPath?: { env?: NodeJS.ProcessEnv; platform?: string },
  ) {}

  modelInputs(webContentsId: number): string[] {
    return this.models.get(webContentsId)?.inputs ?? [];
  }

  engineForTest(webContentsId: number): M2EducationAgentEngine {
    return this.engineOf(webContentsId);
  }

  liveClientCreated(webContentsId: number): boolean {
    return this.engines.has(webContentsId) && !this.models.has(webContentsId);
  }

  async ask(sessionId: string, webContentsId: number, request: string): Promise<EducationAgentAnswer> {
    return this.engineOf(webContentsId).ask(sessionId, webContentsId, request);
  }

  status(sessionId: string, webContentsId: number): EducationAgentStatusView {
    this.service.requireSession(sessionId, webContentsId);
    return this.engineOf(webContentsId).status();
  }

  async pause(sessionId: string, webContentsId: number): Promise<EducationAgentStatusView> {
    this.service.requireSession(sessionId, webContentsId);
    await this.engineOf(webContentsId).pause();
    return this.engineOf(webContentsId).status();
  }

  async resume(sessionId: string, webContentsId: number): Promise<EducationAgentStatusView> {
    this.service.requireSession(sessionId, webContentsId);
    await this.engineOf(webContentsId).resume();
    return this.engineOf(webContentsId).status();
  }

  async stop(sessionId: string, webContentsId: number): Promise<EducationAgentStatusView> {
    this.service.requireSession(sessionId, webContentsId);
    await this.engineOf(webContentsId).stop();
    return this.engineOf(webContentsId).status();
  }

  async takeOver(sessionId: string, webContentsId: number): Promise<EducationAgentStatusView> {
    this.service.requireSession(sessionId, webContentsId);
    await this.engineOf(webContentsId).takeOver();
    return this.engineOf(webContentsId).status();
  }

  async release(sessionId: string, webContentsId: number): Promise<EducationAgentStatusView> {
    this.service.requireSession(sessionId, webContentsId);
    await this.engineOf(webContentsId).release();
    return this.engineOf(webContentsId).status();
  }

  clear(webContentsId: number): void {
    this.engines.get(webContentsId)?.clear();
    this.engines.delete(webContentsId);
    this.models.delete(webContentsId);
  }

  setClientForTest(webContentsId: number, client: ModelClient): void {
    this.engineOf(webContentsId).setClientForTest(client);
  }

  private engineOf(webContentsId: number): M2EducationAgentEngine {
    const existing = this.engines.get(webContentsId);
    if (existing) return existing;
    const scenario = process.env.AI_LAB_M2_LIVE_SCENARIO;
    const limits = this.limits ?? (scenario && isFirstLiveScenario(scenario) ? scenarioLimits(scenario) : undefined);
    if (this.live?.allowed() === true) {
      const engine = new M2EducationAgentEngine(this.service, this.browser, this.live.client(), limits, {
        model: this.live.model,
        countsPaidCalls: true,
        maxOutputTokens: M2_LIVE_MAX_OUTPUT_TOKENS,
        assertPaidReady: (modelCalls) => {
          assertM2PaidPath({ modelCalls, env: this.paidPath?.env, platform: this.paidPath?.platform });
        },
      });
      this.engines.set(webContentsId, engine);
      return engine;
    }
    const model = new M2EducationMockModel();
    const engine = new M2EducationAgentEngine(this.service, this.browser, model, limits);
    this.models.set(webContentsId, model);
    this.engines.set(webContentsId, engine);
    return engine;
  }
}
