import { isM2LiveAllowed, M2_BUDGET_LIMITS, reserveM2Inference } from '../budget';
import { assertMockOrigin } from './liveHosts';
import { MockInstitutionRegistry } from './registry';
import { InstitutionSession } from './session';
import type { InstitutionBrowserProfile, SessionView } from './types';

export interface M2BrowserRuntimeOptions {
  allowMockPasswordEntry?: boolean;
}

/**
 * 기관별 세션 등록부.
 * 브라우저 컨텍스트는 기관마다, 로그인 상태는 사용자마다 분리한다.
 */
export class M2BrowserRuntime {
  private readonly sessions = new Map<string, InstitutionSession>();
  private readonly opening = new Map<string, Promise<InstitutionSession>>();
  readonly registry = new MockInstitutionRegistry();

  constructor(
    private readonly workDir: string,
    private readonly headless = true,
    private readonly options: M2BrowserRuntimeOptions = {},
  ) {}

  liveAllowed(): boolean {
    return isM2LiveAllowed();
  }

  budgetLimits(): typeof M2_BUDGET_LIMITS {
    return M2_BUDGET_LIMITS;
  }

  async requestLiveModel(): Promise<never> {
    return reserveM2Inference();
  }

  registerMockInstitution(profile: InstitutionBrowserProfile): void {
    this.registry.register(profile);
  }

  async openSession(profile: InstitutionBrowserProfile, userId: string, institutionAccountId = userId): Promise<InstitutionSession> {
    this.registry.require(profile);
    const key = sessionKey(profile.institutionId, userId);
    const pending = this.opening.get(key);
    if (pending) return pending;
    const existing = this.sessions.get(key);
    if (existing && existing.view().control !== 'stopped' && existing.view().control !== 'closed') return existing;
    const task = this.createSession(profile, userId, institutionAccountId, key);
    this.opening.set(key, task);
    try {
      return await task;
    } finally {
      this.opening.delete(key);
    }
  }

  getSession(institutionId: string, userId: string): InstitutionSession | undefined {
    return this.sessions.get(sessionKey(institutionId, userId));
  }

  listSessions(): SessionView[] {
    return [...this.sessions.values()].map((s) => s.view());
  }

  async closeAll(): Promise<void> {
    for (const session of this.sessions.values()) await session.close().catch(() => undefined);
    this.sessions.clear();
    this.opening.clear();
  }

  private async createSession(
    profile: InstitutionBrowserProfile,
    userId: string,
    institutionAccountId: string,
    key: string,
  ): Promise<InstitutionSession> {
    this.registry.require(profile);
    assertMockOrigin(profile.allowedOrigin);
    if (profile.liveAccessEnabled) throw new Error('실제 기관 접속은 허용되지 않습니다');
    const session = new InstitutionSession({
      profile,
      userId,
      institutionAccountId,
      workDir: this.workDir,
      headless: this.headless,
      allowMockPasswordEntry: this.options.allowMockPasswordEntry === true,
    });
    await session.open();
    this.sessions.set(key, session);
    return session;
  }
}

function sessionKey(institutionId: string, userId: string): string {
  return `${institutionId}::${userId}`;
}
