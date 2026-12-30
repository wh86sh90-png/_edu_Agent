import { isM2LiveAllowed, M2_BUDGET_LIMITS, reserveM2Inference } from '../budget';
import { InstitutionSession } from './session';
import type { InstitutionBrowserProfile, SessionView } from './types';

/**
 * 기관별 세션 등록부.
 * 브라우저 컨텍스트는 기관마다, 로그인 상태는 사용자마다 분리한다.
 */
export class M2BrowserRuntime {
  private readonly sessions = new Map<string, InstitutionSession>();

  constructor(
    private readonly workDir: string,
    private readonly headless = true,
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

  async openSession(profile: InstitutionBrowserProfile, userId: string): Promise<InstitutionSession> {
    if (profile.liveAccessEnabled) throw new Error('실제 기관 접속은 허용되지 않습니다');
    const key = sessionKey(profile.institutionId, userId);
    const existing = this.sessions.get(key);
    if (existing && existing.view().control !== 'stopped' && existing.view().control !== 'closed') return existing;
    const session = new InstitutionSession({ profile, userId, workDir: this.workDir, headless: this.headless });
    await session.open();
    this.sessions.set(key, session);
    return session;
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
  }
}

function sessionKey(institutionId: string, userId: string): string {
  return `${institutionId}::${userId}`;
}
