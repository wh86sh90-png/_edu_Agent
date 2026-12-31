import { join } from 'node:path';
import type { BrowserAppStatus, BrowserInstitutionChoice, BrowserLookupView } from '../../../shared/m2BrowserIpc';
import type { BrowserLookupRecord, TrainingCourse } from '../../../shared/m2Types';
import { MockInstitution } from '../../../mock-institution/server';
import type { EducationService } from '../service';
import { accountLink, mockPasswordFor } from './accountLinks';
import { linkCourseId } from './courseLink';
import { mockPortalAProfile, mockPortalBProfile } from './profiles';
import { M2BrowserRuntime } from './runtime';
import { BrowserLookupError, type InstitutionBrowserProfile } from './types';

export interface M2AppBrowserOptions {
  headless: boolean;
  allowMockPasswordEntry: boolean;
}

interface ActiveBrowser {
  institutionId: string;
  sessionId: string;
  userId: string;
  lastFailure: string | null;
  lastCheckedAt: string | null;
}

const STALE_SESSION = '세션이 변경되어 이전 조회 결과를 사용하지 않습니다';

/**
 * Electron Main의 앱·브라우저 연결.
 * 모의 기관은 루프백만 열고, 업무 권한은 인증 세션으로 검사한다.
 */
export class M2AppBrowserRuntime {
  private portalA: MockInstitution | null = null;
  private portalB: MockInstitution | null = null;
  private browser: M2BrowserRuntime | null = null;
  private readonly active = new Map<number, ActiveBrowser>();
  private readonly generation = new Map<number, number>();
  private starting: Promise<void> | null = null;

  constructor(
    private readonly service: EducationService,
    private readonly userData: string,
    private readonly options: M2AppBrowserOptions,
  ) {}

  mockLoginEnabled(): boolean {
    return this.options.allowMockPasswordEntry;
  }

  /** 시험용. 모의 기관 응답을 늦춰 세션 전환 중 이전 결과를 확인한다. */
  setMockLatencyForTest(ms: number): void {
    if (this.portalA) this.portalA.latencyMs = ms;
    if (this.portalB) this.portalB.latencyMs = ms;
  }

  /** 시험용. 모의 기관 세션을 만료한다. */
  expireMockSessionsForTest(institutionId: string): void {
    this.mockOf(institutionId)?.expireAllSessions();
  }

  /** 시험용. 목록 표를 숨겨 화면 인식 실패를 만든다. */
  hideMockTablesForTest(institutionId: string, hidden: boolean): void {
    const mock = this.mockOf(institutionId);
    if (mock) mock.hideTables = hidden;
  }

  /** 시험용. 페이지에 신뢰하지 않는 지시 문구를 넣는다. */
  injectMockPageTextForTest(institutionId: string, enabled: boolean): void {
    const mock = this.mockOf(institutionId);
    if (mock) mock.injection = enabled;
  }

  /** 시험용. 연결된 계정과 다른 모의 계정으로 로그인한다. */
  async loginMockAccountForTest(sessionId: string, webContentsId: number, accountId: string, password: string): Promise<void> {
    if (!this.options.allowMockPasswordEntry) throw new Error('자동 비밀번호 입력은 모의 시험에서만 허용됩니다');
    const handle = await this.requireHandle(sessionId, webContentsId);
    await handle.session.mockOnlyLogin(accountId, password);
  }

  /** 시험용. 모의 학습방 진도를 바꾼다. */
  setMockProgressForTest(institutionId: string, accountId: string, courseId: string, progressPercent: number | null): void {
    this.mockOf(institutionId)?.setEnrollmentProgress(accountId, courseId, progressPercent);
  }

  mockEnrollHitsForTest(institutionId: string): number {
    const mock = this.mockOf(institutionId);
    if (!mock) return 0;
    let total = 0;
    for (const [path, count] of mock.hits) {
      if (path.endsWith('/enroll')) total += count;
    }
    return total;
  }

  activeInstitutionId(sessionId: string, webContentsId: number): string | null {
    const active = this.active.get(webContentsId);
    if (!active || active.sessionId !== sessionId) return null;
    return active.institutionId;
  }

  async readUntrustedPageText(sessionId: string, webContentsId: number): Promise<string | null> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    return handle.session.untrustedPageText();
  }

  private mockOf(institutionId: string): MockInstitution | null {
    if (institutionId === 'inst-danjae-mock') return this.portalA;
    if (institutionId === 'inst-other-mock') return this.portalB;
    return null;
  }

  async institutions(sessionId: string, webContentsId: number): Promise<BrowserInstitutionChoice[]> {
    const session = this.requireLearner(sessionId, webContentsId);
    const dataInstitutions = [
      { institutionId: 'inst-danjae-mock', name: '충청북도단재교육연수원(모의)' },
      { institutionId: 'inst-other-mock', name: '가상 제2연수원(모의)' },
    ];
    return dataInstitutions.map((row) => ({
      ...row,
      accountLinked: Boolean(accountLink(row.institutionId, session.userId)),
      liveAccessEnabled: false as const,
    }));
  }

  async launch(sessionId: string, webContentsId: number, institutionId: string): Promise<BrowserAppStatus> {
    const session = this.requireLearner(sessionId, webContentsId);
    const current = this.active.get(webContentsId);
    if (current && (current.sessionId !== sessionId || current.userId !== session.userId || current.institutionId !== institutionId)) {
      await this.closeFor(webContentsId);
    }
    const link = accountLink(institutionId, session.userId);
    if (!link) {
      const failure = '앱 사용자와 연수기관 계정이 연결되어 있지 않습니다';
      await this.recordFailure(sessionId, webContentsId, institutionId, 'login', failure, null);
      throw new Error(failure);
    }
    await this.ensureBrowser();
    const profile = this.profileFor(link.variant);
    const token = this.tokenOf(webContentsId);
    await this.browser!.openSession(profile, session.userId, link.institutionAccountId);
    this.assertLaunchCurrent(webContentsId, token, sessionId);
    this.active.set(webContentsId, {
      institutionId,
      sessionId,
      userId: session.userId,
      lastFailure: null,
      lastCheckedAt: null,
    });
    return this.status(sessionId, webContentsId);
  }

  async status(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    this.requireLearner(sessionId, webContentsId);
    const current = this.active.get(webContentsId);
    if (!current || current.sessionId !== sessionId) {
      return emptyStatus();
    }
    const link = accountLink(current.institutionId, current.userId);
    const profile = link ? this.safeProfile(link.variant) : null;
    const view = profile ? this.browser?.getSession(profile.institutionId, current.userId)?.view() : undefined;
    return {
      institutionId: current.institutionId,
      institutionName: current.institutionId === 'inst-danjae-mock' ? '충청북도단재교육연수원(모의)' : '가상 제2연수원(모의)',
      loginState: view?.loginState ?? 'none',
      identityConfirmed: view?.identityConfirmed ?? false,
      control: view?.control ?? 'none',
      checkedAt: current.lastCheckedAt,
      source: current.lastCheckedAt ? 'mock' : null,
      failureReason: current.lastFailure,
    };
  }

  async beginLogin(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    await handle.session.beginUserLogin();
    this.assertCurrent(webContentsId, handle.token, sessionId);
    handle.active.lastFailure = null;
    return this.status(sessionId, webContentsId);
  }

  async confirmLogin(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    try {
      const state = await handle.session.confirmUserLogin();
      this.assertCurrent(webContentsId, handle.token, sessionId);
      const at = new Date().toISOString();
      handle.active.lastCheckedAt = at;
      if (state !== 'logged_in' || !handle.session.identityLink().confirmed) {
        const failure = state === 'expired' ? '로그인이 만료되었습니다' : '로그인 상태를 화면 근거로 확인하지 못했습니다';
        handle.active.lastFailure = failure;
        await this.recordFailure(sessionId, webContentsId, handle.active.institutionId, 'login', failure, null);
        throw new Error(failure);
      }
      handle.active.lastFailure = null;
      await this.service.appendBrowserLookup(sessionId, webContentsId, {
        institutionId: handle.active.institutionId,
        kind: 'login',
        status: 'success',
        source: 'mock',
        checkedAt: at,
        failureReason: null,
        query: null,
        courses: [],
        myRoom: [],
      });
      return this.status(sessionId, webContentsId);
    } catch (e) {
      const failure = messageOf(e);
      if (this.isStale(webContentsId, handle.token, sessionId) || failure === STALE_SESSION) throw new Error(STALE_SESSION);
      handle.active.lastFailure = failure;
      handle.active.lastCheckedAt = new Date().toISOString();
      if (!(e instanceof Error && e.message === failure && failure.includes('화면 근거'))) {
        await this.recordFailure(sessionId, webContentsId, handle.active.institutionId, 'login', failure, null).catch(() => undefined);
      }
      throw new Error(failure);
    }
  }

  async mockLogin(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    if (!this.options.allowMockPasswordEntry) throw new Error('자동 비밀번호 입력은 모의 시험에서만 허용됩니다');
    const handle = await this.requireHandle(sessionId, webContentsId);
    const link = accountLink(handle.active.institutionId, handle.active.userId);
    if (!link) throw new Error('연결된 기관 계정이 없습니다');
    await handle.session.mockOnlyLogin(link.institutionAccountId, mockPasswordFor(link.variant, link.institutionAccountId));
    this.assertCurrent(webContentsId, handle.token, sessionId);
    return this.confirmLogin(sessionId, webContentsId);
  }

  async search(sessionId: string, webContentsId: number, query: string): Promise<BrowserLookupView> {
    const at = new Date().toISOString();
    let handle: Awaited<ReturnType<M2AppBrowserRuntime['requireReady']>> | null = null;
    try {
      handle = await this.requireReady(sessionId, webContentsId);
      const hits = await handle.session.searchCourses(query);
      this.assertCurrent(webContentsId, handle.token, sessionId);
      const courses = await this.linkCourses(handle.active.institutionId, hits);
      this.assertCurrent(webContentsId, handle.token, sessionId);
      const saved = await this.service.appendBrowserLookup(sessionId, webContentsId, {
        institutionId: handle.active.institutionId,
        kind: 'search',
        status: 'success',
        source: 'mock',
        checkedAt: at,
        failureReason: null,
        query: query.trim() || null,
        courses,
        myRoom: [],
      });
      this.assertCurrent(webContentsId, handle.token, sessionId);
      handle.active.lastFailure = null;
      handle.active.lastCheckedAt = at;
      return this.viewOf(saved, await this.service.listCourses());
    } catch (e) {
      const failure = messageOf(e);
      if (handle && (this.isStale(webContentsId, handle.token, sessionId) || failure === STALE_SESSION)) {
        throw new Error(STALE_SESSION);
      }
      if (handle) {
        handle.active.lastFailure = failure;
        handle.active.lastCheckedAt = at;
        await this.recordFailure(sessionId, webContentsId, handle.active.institutionId, 'search', failure, query.trim() || null);
      } else {
        const active = this.active.get(webContentsId);
        if (active && active.sessionId === sessionId) {
          active.lastFailure = failure;
          active.lastCheckedAt = at;
          await this.recordFailure(sessionId, webContentsId, active.institutionId, 'search', failure, query.trim() || null).catch(() => undefined);
        }
      }
      throw new Error(failure);
    }
  }

  async myRoom(sessionId: string, webContentsId: number): Promise<BrowserLookupView> {
    const at = new Date().toISOString();
    let handle: Awaited<ReturnType<M2AppBrowserRuntime['requireReady']>> | null = null;
    try {
      handle = await this.requireReady(sessionId, webContentsId);
      const rows = await handle.session.lookupMyRoom();
      this.assertCurrent(webContentsId, handle.token, sessionId);
      const myRoom = await this.linkRoom(handle.active.institutionId, rows);
      this.assertCurrent(webContentsId, handle.token, sessionId);
      const saved = await this.service.appendBrowserLookup(sessionId, webContentsId, {
        institutionId: handle.active.institutionId,
        kind: 'my_room',
        status: 'success',
        source: 'mock',
        checkedAt: at,
        failureReason: null,
        query: null,
        courses: [],
        myRoom,
      });
      this.assertCurrent(webContentsId, handle.token, sessionId);
      handle.active.lastFailure = null;
      handle.active.lastCheckedAt = at;
      return this.viewOf(saved, await this.service.listCourses());
    } catch (e) {
      const failure = messageOf(e);
      if (handle && (this.isStale(webContentsId, handle.token, sessionId) || failure === STALE_SESSION)) {
        throw new Error(STALE_SESSION);
      }
      if (handle) {
        handle.active.lastFailure = failure;
        handle.active.lastCheckedAt = at;
        await this.recordFailure(sessionId, webContentsId, handle.active.institutionId, 'my_room', failure, null);
      } else {
        const active = this.active.get(webContentsId);
        if (active && active.sessionId === sessionId) {
          active.lastFailure = failure;
          active.lastCheckedAt = at;
          await this.recordFailure(sessionId, webContentsId, active.institutionId, 'my_room', failure, null).catch(() => undefined);
        }
      }
      throw new Error(failure);
    }
  }

  async pause(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    this.bump(webContentsId);
    await handle.session.pause();
    return this.status(sessionId, webContentsId);
  }

  async resume(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    handle.session.resume();
    return this.status(sessionId, webContentsId);
  }

  async stop(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    await handle.session.stop();
    this.assertCurrent(webContentsId, handle.token, sessionId);
    handle.active.lastFailure = '세션이 중지되었습니다';
    return this.status(sessionId, webContentsId);
  }

  async takeOver(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    this.bump(webContentsId);
    handle.session.takeOver();
    return this.status(sessionId, webContentsId);
  }

  async release(sessionId: string, webContentsId: number): Promise<BrowserAppStatus> {
    const handle = await this.requireHandle(sessionId, webContentsId);
    handle.session.releaseToAgent();
    return this.status(sessionId, webContentsId);
  }

  async lookups(sessionId: string, webContentsId: number): Promise<BrowserLookupView[]> {
    this.requireLearner(sessionId, webContentsId);
    const rows = await this.service.listOwnBrowserLookups(sessionId, webContentsId);
    const courses = await this.service.listCourses();
    return rows.map((row) => this.viewOf(row, courses));
  }

  async closeFor(webContentsId: number): Promise<void> {
    this.bump(webContentsId);
    const current = this.active.get(webContentsId);
    this.active.delete(webContentsId);
    if (!current || !this.browser) return;
    const link = accountLink(current.institutionId, current.userId);
    if (!link) return;
    const profile = this.safeProfile(link.variant);
    const session = profile ? this.browser.getSession(profile.institutionId, current.userId) : undefined;
    if (session) await session.close().catch(() => undefined);
  }

  async stopAll(): Promise<void> {
    for (const id of this.active.keys()) this.bump(id);
    this.active.clear();
    if (this.browser) await this.browser.closeAll().catch(() => undefined);
    this.browser = null;
    if (this.portalA) await this.portalA.stop().catch(() => undefined);
    if (this.portalB) await this.portalB.stop().catch(() => undefined);
    this.portalA = null;
    this.portalB = null;
  }

  private requireLearner(sessionId: string, webContentsId: number) {
    const session = this.service.requireSession(sessionId, webContentsId);
    if (session.role !== 'learner') throw new Error('일반 사용자만 기관 브라우저를 사용할 수 있습니다');
    return session;
  }

  private async requireHandle(sessionId: string, webContentsId: number) {
    const session = this.requireLearner(sessionId, webContentsId);
    const active = this.active.get(webContentsId);
    if (!active || active.sessionId !== sessionId || active.userId !== session.userId) {
      throw new Error('브라우저를 먼저 실행하세요');
    }
    const link = accountLink(active.institutionId, active.userId);
    if (!link || !this.browser) throw new Error('브라우저가 실행되어 있지 않습니다');
    const profile = this.profileFor(link.variant);
    const browserSession = this.browser.getSession(profile.institutionId, active.userId);
    if (!browserSession) throw new Error('브라우저가 실행되어 있지 않습니다');
    return { session: browserSession, active, token: this.tokenOf(webContentsId) };
  }

  private async requireReady(sessionId: string, webContentsId: number) {
    const handle = await this.requireHandle(sessionId, webContentsId);
    const view = handle.session.view();
    if (view.control === 'paused') throw new Error('작업이 일시정지되어 있습니다');
    if (view.control === 'user') throw new Error('사용자가 브라우저 제어권을 가지고 있습니다');
    if (view.control === 'stopped' || view.control === 'closed') throw new Error('세션이 중지되었습니다');
    if (view.loginState !== 'logged_in' || !view.identityConfirmed) {
      throw new Error('로그인 확인 전에는 조회할 수 없습니다');
    }
    return handle;
  }

  private async ensureBrowser(): Promise<void> {
    if (this.browser) return;
    if (this.starting) return this.starting;
    this.starting = this.startBrowser();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async startBrowser(): Promise<void> {
    this.portalA = new MockInstitution({ variant: 'portal-a' });
    this.portalB = new MockInstitution({ variant: 'portal-b' });
    await this.portalA.start();
    await this.portalB.start();
    const runtime = new M2BrowserRuntime(join(this.userData, 'm2', 'browser'), this.options.headless, {
      allowMockPasswordEntry: this.options.allowMockPasswordEntry,
    });
    runtime.registerMockInstitution(mockPortalAProfile(this.portalA));
    runtime.registerMockInstitution(mockPortalBProfile(this.portalB));
    this.browser = runtime;
  }

  private profileFor(variant: 'portal-a' | 'portal-b'): InstitutionBrowserProfile {
    const profile = this.safeProfile(variant);
    if (!profile) throw new Error('모의 기관이 준비되지 않았습니다');
    return profile;
  }

  private safeProfile(variant: 'portal-a' | 'portal-b'): InstitutionBrowserProfile | null {
    if (variant === 'portal-a' && this.portalA) return mockPortalAProfile(this.portalA);
    if (variant === 'portal-b' && this.portalB) return mockPortalBProfile(this.portalB);
    return null;
  }

  private async linkCourses(institutionId: string, hits: Array<{ externalCourseId: string; title: string; educationYear: number; hours: number }>) {
    const courses = await this.service.listCourses();
    return hits.map((hit) => ({
      ...hit,
      linkedCourseId: linkCourseId(courses, institutionId, hit.externalCourseId, hit.educationYear),
    }));
  }

  private async linkRoom(institutionId: string, rows: Array<{ externalCourseId: string; title: string; progressPercent: number | null; completed: boolean; educationYear?: number | null }>) {
    const courses = await this.service.listCourses();
    return rows.map((row) => ({
      ...row,
      educationYear: row.educationYear ?? null,
      linkedCourseId: linkCourseId(courses, institutionId, row.externalCourseId, row.educationYear ?? null),
    }));
  }

  private async recordFailure(
    sessionId: string,
    webContentsId: number,
    institutionId: string,
    kind: BrowserLookupRecord['kind'],
    failureReason: string,
    query: string | null,
  ): Promise<void> {
    await this.service.appendBrowserLookup(sessionId, webContentsId, {
      institutionId,
      kind,
      status: 'failed',
      source: 'mock',
      checkedAt: new Date().toISOString(),
      failureReason,
      query,
      courses: [],
      myRoom: [],
    });
  }

  private viewOf(row: BrowserLookupRecord, courses: TrainingCourse[]): BrowserLookupView {
    const titleOf = (id: string | null) => courses.find((c) => c.id === id)?.title ?? null;
    return {
      id: row.id,
      institutionId: row.institutionId,
      kind: row.kind,
      status: row.status,
      source: row.source,
      checkedAt: row.checkedAt,
      failureReason: row.failureReason,
      query: row.query,
      courses: row.courses.map((c) => ({ ...c, linkedCourseTitle: titleOf(c.linkedCourseId) })),
      myRoom: row.myRoom.map((c) => ({
        ...c,
        educationYear: c.educationYear ?? null,
        linkedCourseTitle: titleOf(c.linkedCourseId),
      })),
    };
  }

  private tokenOf(webContentsId: number): number {
    return this.generation.get(webContentsId) ?? 0;
  }

  private bump(webContentsId: number): void {
    this.generation.set(webContentsId, this.tokenOf(webContentsId) + 1);
  }

  private isStale(webContentsId: number, token: number, sessionId: string): boolean {
    if (this.tokenOf(webContentsId) !== token) return true;
    const active = this.active.get(webContentsId);
    return !active || active.sessionId !== sessionId;
  }

  private assertCurrent(webContentsId: number, token: number, sessionId: string): void {
    if (this.isStale(webContentsId, token, sessionId)) throw new Error(STALE_SESSION);
  }

  private assertLaunchCurrent(webContentsId: number, token: number, sessionId: string): void {
    if (this.tokenOf(webContentsId) !== token) throw new Error(STALE_SESSION);
    this.service.requireSession(sessionId, webContentsId);
  }
}

function emptyStatus(): BrowserAppStatus {
  return {
    institutionId: null,
    institutionName: null,
    loginState: 'none',
    identityConfirmed: false,
    control: 'none',
    checkedAt: null,
    source: null,
    failureReason: null,
  };
}

function messageOf(error: unknown): string {
  if (error instanceof BrowserLookupError) return error.message;
  if (error instanceof Error) return error.message;
  return '조회에 실패했습니다';
}
