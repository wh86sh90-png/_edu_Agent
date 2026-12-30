import type { ModelClient } from '../../api/types';
import type { EducationAgentAnswer, EducationAgentStatusView } from '../../../shared/m2AgentIpc';
import type { M2AppBrowserRuntime } from '../browser/appRuntime';
import type { EducationService } from '../service';
import { M2EducationAgentEngine } from './engine';
import { M2EducationMockModel } from './mockModel';

/** 창마다 자연어 조회 작업을 둔다. 유료 모델은 만들지 않는다. */
export class M2EducationAgentRuntime {
  private readonly engines = new Map<number, M2EducationAgentEngine>();
  private readonly models = new Map<number, M2EducationMockModel>();

  constructor(
    private readonly service: EducationService,
    private readonly browser: M2AppBrowserRuntime,
  ) {}

  modelInputs(webContentsId: number): string[] {
    return this.models.get(webContentsId)?.inputs ?? [];
  }

  engineForTest(webContentsId: number): M2EducationAgentEngine {
    return this.engineOf(webContentsId);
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
    const model = new M2EducationMockModel();
    const engine = new M2EducationAgentEngine(this.service, this.browser, model);
    this.models.set(webContentsId, model);
    this.engines.set(webContentsId, engine);
    return engine;
  }
}
