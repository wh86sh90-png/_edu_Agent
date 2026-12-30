import { join } from 'node:path';
import { BrowserEngine } from '../../browser/engine';
import { isM2LiveAllowed, reserveM2Inference } from '../budget';
import { institutionAccessPolicy, isInstitutionSensitiveUrl } from './policy';
import { sanitizeForModel } from './privacy';
import { recognizeScreen } from './recognition';
import type { InstitutionBrowserProfile, LoginState, ModelScreenPayload, SessionControl, SessionView } from './types';

export interface InstitutionSessionOptions {
  profile: InstitutionBrowserProfile;
  userId: string;
  workDir: string;
  headless: boolean;
  actionTimeoutMs?: number;
}

/**
 * 기관·사용자별 브라우저 세션.
 * 비밀번호는 사용자 직접 로그인에만 쓰고 모델 입력과 반환값에 넣지 않는다.
 */
export class InstitutionSession {
  readonly profile: InstitutionBrowserProfile;
  readonly userId: string;
  private engine: BrowserEngine | null = null;
  private control: SessionControl = 'closed';
  private loginState: LoginState = 'logged_out';
  private paused = false;

  constructor(private readonly o: InstitutionSessionOptions) {
    this.profile = o.profile;
    this.userId = o.userId;
  }

  view(): SessionView {
    return {
      institutionId: this.profile.institutionId,
      userId: this.userId,
      loginState: this.loginState,
      control: this.control,
      url: this.engine?.currentUrl() ?? '',
    };
  }

  blockedRequests(): ReadonlyArray<{ url: string; reason: string }> {
    return this.engine?.blockedRequests() ?? [];
  }

  async open(): Promise<void> {
    if (this.engine) return;
    this.engine = new BrowserEngine({
      allowedOrigin: this.profile.allowedOrigin,
      downloadDir: join(this.o.workDir, 'downloads', this.profile.institutionId, this.userId),
      headless: this.o.headless,
      actionTimeoutMs: this.o.actionTimeoutMs ?? 8_000,
      policy: institutionAccessPolicy(this.profile),
    });
    await this.engine.launch();
    this.control = 'agent';
    this.paused = false;
  }

  async close(): Promise<void> {
    this.control = 'stopped';
    this.paused = false;
    const engine = this.engine;
    this.engine = null;
    this.loginState = 'logged_out';
    if (engine) await engine.close().catch(() => undefined);
  }

  takeOver(): void {
    this.requireEngine();
    this.engine!.takeOver();
    this.control = 'user';
  }

  releaseToAgent(): void {
    this.requireEngine();
    this.engine!.releaseToAgent();
    this.control = this.paused ? 'paused' : 'agent';
  }

  async pause(): Promise<void> {
    this.requireEngine();
    this.paused = true;
    this.control = 'paused';
    this.engine!.invalidate();
  }

  resume(): void {
    this.requireEngine();
    if (this.control === 'stopped') throw new Error('중지된 세션은 재개할 수 없습니다');
    this.paused = false;
    this.control = this.engine!.getState() === 'user' ? 'user' : 'agent';
  }

  async stop(): Promise<void> {
    if (this.engine) await this.engine.interrupt().catch(() => undefined);
    await this.close();
  }

  /** 사용자가 보이는 브라우저에서 직접 로그인한다. 에이전트 도구는 이 함수를 호출하지 않는다. */
  async userLogin(userId: string, password: string): Promise<LoginState> {
    const engine = this.requireEngine();
    if (this.control !== 'user') this.takeOver();
    await engine.userNavigate(this.profile.loginPath);
    await engine.userFill(this.profile.loginUserSelector, userId);
    await engine.userFill(this.profile.loginPasswordSelector, password);
    await engine.userClick(this.profile.loginSubmitSelector);
    this.releaseToAgent();
    return this.checkLoginState();
  }

  async beginUserLogin(): Promise<void> {
    const engine = this.requireEngine();
    this.takeOver();
    await engine.userNavigate(this.profile.loginPath);
  }

  async checkLoginState(): Promise<LoginState> {
    const engine = this.requireAgentEngine();
    await engine.navigate(this.profile.myRoomPath);
    const previous = this.loginState;
    const recognized = await recognizeScreen(engine, this.profile);
    if (recognized.screen === 'search' || recognized.screen === 'my_room' || recognized.screen === 'course') {
      this.loginState = 'logged_in';
    } else if (recognized.screen === 'login' || recognized.screen === 'expired') {
      this.loginState = previous === 'logged_in' ? 'expired' : 'logged_out';
    } else {
      this.loginState = recognized.loginState;
    }
    return this.loginState;
  }

  async modelScreen(): Promise<ModelScreenPayload | null> {
    if (this.control === 'user' || this.paused || this.control === 'paused' || this.control === 'stopped' || this.control === 'closed') return null;
    const engine = this.requireEngine();
    if (isInstitutionSensitiveUrl(engine.currentUrl(), this.profile) || (await engine.hasPasswordField())) return null;
    const recognized = await recognizeScreen(engine, this.profile);
    const payload: ModelScreenPayload = {
      institutionId: this.profile.institutionId,
      screen: recognized.screen,
      url: recognized.snapshot.url,
      title: recognized.snapshot.title,
      text: recognized.snapshot.text,
      elements: recognized.snapshot.elements.map((el) => ({ ref: el.ref, role: el.role, name: el.name })),
      loginState: recognized.loginState,
    };
    return sanitizeForModel({ profile: this.profile, payload });
  }

  async searchCourses(query: string): Promise<ReturnType<typeof recognizeScreen> extends Promise<infer T> ? T : never> {
    this.assertReadable();
    const engine = this.requireAgentEngine();
    const q = typeof query === 'string' ? query.trim().slice(0, 80) : '';
    const path = q ? `${this.profile.searchPath}?${this.profile.searchQueryParam}=${encodeURIComponent(q)}` : this.profile.searchPath;
    await engine.navigate(path);
    const state = await this.refreshLoginFromCurrent();
    if (state !== 'logged_in') throw new Error(state === 'expired' ? '로그인이 만료되었습니다' : '로그인이 필요합니다');
    return recognizeScreen(engine, this.profile);
  }

  async lookupMyRoom(): Promise<ReturnType<typeof recognizeScreen> extends Promise<infer T> ? T : never> {
    this.assertReadable();
    const engine = this.requireAgentEngine();
    await engine.navigate(this.profile.myRoomPath);
    const state = await this.refreshLoginFromCurrent();
    if (state !== 'logged_in') throw new Error(state === 'expired' ? '로그인이 만료되었습니다' : '로그인이 필요합니다');
    return recognizeScreen(engine, this.profile);
  }

  async navigate(path: string): Promise<void> {
    this.assertReadable();
    await this.requireAgentEngine().navigate(path);
  }

  async requestLiveModel(): Promise<never> {
    if (!isM2LiveAllowed()) await reserveM2Inference();
    throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
  }

  private async refreshLoginFromCurrent(): Promise<LoginState> {
    const engine = this.requireAgentEngine();
    const previous = this.loginState;
    const recognized = await recognizeScreen(engine, this.profile);
    if (recognized.screen === 'search' || recognized.screen === 'my_room' || recognized.screen === 'course') {
      this.loginState = 'logged_in';
    } else if (recognized.screen === 'login' || recognized.screen === 'expired') {
      this.loginState = previous === 'logged_in' ? 'expired' : recognized.loginState === 'expired' ? 'expired' : 'logged_out';
    } else {
      this.loginState = recognized.loginState;
    }
    return this.loginState;
  }

  private assertReadable(): void {
    if (this.paused || this.control === 'paused') throw new Error('작업이 일시정지되어 있습니다');
    if (this.control === 'stopped' || this.control === 'closed') throw new Error('세션이 중지되었습니다');
    if (this.control === 'user') throw new Error('사용자가 브라우저 제어권을 가지고 있습니다');
  }

  private requireEngine(): BrowserEngine {
    if (!this.engine || this.control === 'closed' || this.control === 'stopped') throw new Error('브라우저가 실행되어 있지 않습니다');
    return this.engine;
  }

  private requireAgentEngine(): BrowserEngine {
    const engine = this.requireEngine();
    this.assertReadable();
    return engine;
  }
}
