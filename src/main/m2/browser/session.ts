import { join } from 'node:path';
import { BrowserEngine } from '../../browser/engine';
import { isM2LiveAllowed, reserveM2Inference } from '../budget';
import { assertMockOrigin } from './liveHosts';
import { institutionAccessPolicy, isInstitutionSensitiveUrl } from './policy';
import { businessModelPayload, redactPersonal, sanitizeForModel } from './privacy';
import { assertLookupScreen, recognizeScreen } from './recognition';
import {
  BrowserLookupError,
  type CourseSearchHit,
  type InstitutionBrowserProfile,
  type LoginState,
  type ModelScreenPayload,
  type MyRoomRow,
  type SessionControl,
  type SessionView,
} from './types';

export interface InstitutionSessionOptions {
  profile: InstitutionBrowserProfile;
  userId: string;
  institutionAccountId: string;
  workDir: string;
  headless: boolean;
  actionTimeoutMs?: number;
  allowMockPasswordEntry?: boolean;
}

/**
 * 기관·사용자별 브라우저 세션.
 * 실제 로그인은 사용자 직접 입력이다. 비밀번호 자동 입력은 모의 시험에서만 허용한다.
 */
export class InstitutionSession {
  readonly profile: InstitutionBrowserProfile;
  readonly userId: string;
  readonly institutionAccountId: string;
  private engine: BrowserEngine | null = null;
  private control: SessionControl = 'closed';
  private loginState: LoginState = 'logged_out';
  private paused = false;
  private epoch = 0;
  private halted: BrowserLookupError | null = null;
  private identityConfirmed = false;

  constructor(private readonly o: InstitutionSessionOptions) {
    this.profile = o.profile;
    this.userId = o.userId;
    this.institutionAccountId = o.institutionAccountId;
  }

  view(): SessionView {
    return {
      institutionId: this.profile.institutionId,
      userId: this.userId,
      institutionAccountId: this.institutionAccountId,
      identityConfirmed: this.identityConfirmed,
      loginState: this.loginState,
      control: this.control,
      url: this.engine?.currentUrl() ?? '',
    };
  }

  blockedRequests(): ReadonlyArray<{ url: string; reason: string }> {
    return this.engine?.blockedRequests() ?? [];
  }

  currentEpoch(): number {
    return this.epoch;
  }

  async open(): Promise<void> {
    if (this.engine) return;
    if (this.profile.liveAccessEnabled) throw new Error('실제 기관 접속은 허용되지 않습니다');
    assertMockOrigin(this.profile.allowedOrigin);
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
    this.halted = null;
    this.bump();
  }

  async close(): Promise<void> {
    this.control = 'stopped';
    this.paused = false;
    this.bump();
    const engine = this.engine;
    this.engine = null;
    this.loginState = 'logged_out';
    this.identityConfirmed = false;
    if (engine) await engine.close().catch(() => undefined);
  }

  takeOver(): void {
    this.requireEngine();
    this.engine!.takeOver();
    this.control = 'user';
    this.bump();
  }

  releaseToAgent(): void {
    this.requireEngine();
    this.engine!.releaseToAgent();
    this.control = this.paused ? 'paused' : 'agent';
    this.bump();
  }

  async pause(): Promise<void> {
    this.requireEngine();
    this.paused = true;
    this.control = 'paused';
    this.engine!.invalidate();
    this.bump();
  }

  resume(): void {
    this.requireEngine();
    if (this.control === 'stopped') throw new Error('중지된 세션은 재개할 수 없습니다');
    this.paused = false;
    this.control = this.engine!.getState() === 'user' ? 'user' : 'agent';
    this.bump();
  }

  async stop(): Promise<void> {
    this.bump();
    if (this.engine) await this.engine.interrupt().catch(() => undefined);
    await this.close();
  }

  async beginUserLogin(): Promise<void> {
    const engine = this.requireEngine();
    this.takeOver();
    await engine.userNavigate(this.profile.loginPath);
  }

  async userFill(selector: string, value: string): Promise<void> {
    if (this.control !== 'user') throw new Error('사용자 제어권에서만 직접 입력할 수 있습니다');
    await this.requireEngine().userFill(selector, value);
  }

  async userClick(selector: string): Promise<void> {
    if (this.control !== 'user') throw new Error('사용자 제어권에서만 직접 조작할 수 있습니다');
    await this.requireEngine().userClick(selector);
  }

  /** 사용자가 로그인을 마친 뒤 화면 근거로 완료를 확인한다. 경로 변경만으로는 성공이 아니다. */
  async confirmUserLogin(): Promise<LoginState> {
    if (this.control === 'user') this.releaseToAgent();
    const state = await this.checkLoginState();
    if (state === 'logged_in') this.halted = null;
    else this.identityConfirmed = false;
    return state;
  }

  identityLink(): { userId: string; institutionAccountId: string; confirmed: boolean } {
    return { userId: this.userId, institutionAccountId: this.institutionAccountId, confirmed: this.identityConfirmed };
  }

  /**
   * 모의 시험 전용 비밀번호 입력. 실제 로그인 경로에서는 호출하지 않는다.
   */
  async mockOnlyLogin(accountId: string, password: string): Promise<LoginState> {
    if (!this.o.allowMockPasswordEntry) throw new Error('자동 비밀번호 입력은 모의 시험에서만 허용됩니다');
    const engine = this.requireEngine();
    if (this.control !== 'user') this.takeOver();
    await engine.userNavigate(this.profile.loginPath);
    await engine.userFill(this.profile.loginUserSelector, accountId);
    await engine.userFill(this.profile.loginPasswordSelector, password);
    await engine.userClick(this.profile.loginSubmitSelector);
    return this.confirmUserLogin();
  }

  async checkLoginState(): Promise<LoginState> {
    const engine = this.requireAgentEngine();
    const epoch = this.epoch;
    await engine.navigate(this.profile.myRoomPath);
    this.assertEpoch(epoch);
    const previous = this.loginState;
    const recognized = await recognizeScreen(engine, this.profile);
    this.assertEpoch(epoch);
    this.loginState = this.resolveLoginState(recognized, previous);
    this.identityConfirmed = false;
    if (this.loginState === 'logged_in') {
      this.assertIdentity(recognized.institutionAccount);
      this.identityConfirmed = true;
    }
    if (this.loginState === 'expired') this.halt(new BrowserLookupError('expired', '로그인이 만료되었습니다'));
    return this.loginState;
  }

  /** 페이지 문구는 신뢰하지 않는 데이터다. 로그인 화면과 개인정보는 모델에 보내지 않는다. */
  async untrustedPageText(): Promise<string | null> {
    if (this.control !== 'agent' || this.paused || this.halted) return null;
    const engine = this.requireEngine();
    if (isInstitutionSensitiveUrl(engine.currentUrl(), this.profile) || (await engine.hasPasswordField())) return null;
    try {
      const snapshot = await engine.snapshot();
      return redactPersonal(snapshot.text, this.profile).slice(0, 500);
    } catch {
      return null;
    }
  }

  async modelScreen(): Promise<ModelScreenPayload | null> {
    if (this.control !== 'agent' || this.paused || this.halted) return null;
    const engine = this.requireEngine();
    const epoch = this.epoch;
    const generation = engine.screenGeneration();
    if (isInstitutionSensitiveUrl(engine.currentUrl(), this.profile) || (await engine.hasPasswordField())) return null;
    let recognized: Awaited<ReturnType<typeof recognizeScreen>>;
    try {
      recognized = await recognizeScreen(engine, this.profile);
    } catch {
      return null;
    }
    if (epoch !== this.epoch || generation !== engine.screenGeneration()) return null;
    if (this.control !== 'agent' || this.paused || this.halted) return null;
    if (recognized.loginState === 'logged_in') {
      if (!recognized.institutionAccount || recognized.institutionAccount !== this.institutionAccountId) return null;
    } else if (this.loginState === 'logged_in') {
      return null;
    }
    return sanitizeForModel({
      profile: this.profile,
      payload: businessModelPayload({
        institutionId: this.profile.institutionId,
        screen: recognized.screen,
        loginState: recognized.loginState,
        courses: recognized.courses,
        myRoom: recognized.myRoom,
      }),
    });
  }

  async searchCourses(query: string): Promise<CourseSearchHit[]> {
    this.assertReadable();
    this.assertNotHalted();
    const engine = this.requireAgentEngine();
    const epoch = this.epoch;
    const q = typeof query === 'string' ? query.trim().slice(0, 80) : '';
    const path = q ? `${this.profile.searchPath}?${this.profile.searchQueryParam}=${encodeURIComponent(q)}` : this.profile.searchPath;
    await this.runLookupStep(epoch, () => engine.navigate(path));
    await this.assertReadyForLookup(epoch);
    const recognized = await this.runLookupStep(epoch, () => recognizeScreen(engine, this.profile));
    assertLookupScreen(recognized, 'search');
    return recognized.courses;
  }

  async lookupMyRoom(): Promise<MyRoomRow[]> {
    this.assertReadable();
    this.assertNotHalted();
    const engine = this.requireAgentEngine();
    const epoch = this.epoch;
    await this.runLookupStep(epoch, () => engine.navigate(this.profile.myRoomPath));
    await this.assertReadyForLookup(epoch);
    const recognized = await this.runLookupStep(epoch, () => recognizeScreen(engine, this.profile));
    assertLookupScreen(recognized, 'my_room');
    return recognized.myRoom;
  }

  async navigate(path: string): Promise<void> {
    this.assertReadable();
    this.assertNotHalted();
    await this.requireAgentEngine().navigate(path);
  }

  async requestLiveModel(): Promise<never> {
    if (!isM2LiveAllowed()) await reserveM2Inference();
    throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
  }

  /** 시험용: 현재 페이지에서 요청을 보내 정책 차단을 확인한다. */
  async probeFetch(url: string, method: string): Promise<void> {
    this.assertReadable();
    await this.requireAgentEngine().probeFetch(url, method);
  }

  /** 시험용: 절대 URL 이동을 시도한다. */
  async probeNavigate(url: string): Promise<void> {
    this.assertReadable();
    await this.requireAgentEngine().probeNavigate(url);
  }

  private async assertReadyForLookup(epoch: number): Promise<void> {
    const engine = this.requireAgentEngine();
    const recognized = await recognizeScreen(engine, this.profile);
    this.assertEpoch(epoch);
    const state = this.resolveLoginState(recognized, this.loginState);
    this.loginState = state;
    if (state === 'expired') {
      this.halt(new BrowserLookupError('expired', '로그인이 만료되었습니다'));
      throw this.halted;
    }
    if (state !== 'logged_in') {
      this.halt(new BrowserLookupError('login_required', '로그인이 필요합니다'));
      throw this.halted;
    }
    this.assertIdentity(recognized.institutionAccount);
    this.identityConfirmed = true;
  }

  private resolveLoginState(recognized: Awaited<ReturnType<typeof recognizeScreen>>, previous: LoginState): LoginState {
    if (recognized.loginState === 'logged_in') return 'logged_in';
    if (recognized.screen === 'expired' || recognized.loginState === 'expired') return previous === 'logged_in' ? 'expired' : 'logged_out';
    if (recognized.screen === 'login' || recognized.loginState === 'logged_out') return previous === 'logged_in' ? 'expired' : 'logged_out';
    return 'auth_required';
  }

  private assertIdentity(account: string | null): void {
    if (!account || account !== this.institutionAccountId) {
      this.halt(new BrowserLookupError('identity_mismatch', '앱 사용자와 연수기관 로그인 계정이 일치하지 않습니다'));
      throw this.halted;
    }
  }

  private halt(error: BrowserLookupError): void {
    this.halted = error;
    this.identityConfirmed = false;
  }

  private assertNotHalted(): void {
    if (this.halted) throw this.halted;
  }

  private bump(): void {
    this.epoch += 1;
  }

  private async runLookupStep<T>(epoch: number, step: () => Promise<T>): Promise<T> {
    try {
      const value = await step();
      this.assertEpoch(epoch);
      return value;
    } catch (e) {
      if (epoch !== this.epoch || this.control === 'stopped' || this.control === 'closed' || this.paused || this.control === 'user') {
        throw new BrowserLookupError('control_changed', '제어 상태가 바뀌어 이전 화면 결과를 사용하지 않습니다');
      }
      throw e;
    }
  }

  private assertEpoch(epoch: number): void {
    if (epoch !== this.epoch) throw new BrowserLookupError('control_changed', '제어 상태가 바뀌어 이전 화면 결과를 사용하지 않습니다');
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
