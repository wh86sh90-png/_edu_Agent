import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Download, type Frame, type Locator, type Page, type Request, type Response } from 'playwright-core';
import { m1AccessPolicy, type BrowserAccessPolicy } from './accessPolicy';
import { isStateChangingClick, loginApprovalFingerprint } from './policy';
import { BrowserEngineError, type DownloadRecord, type EngineState, type PageSnapshot, type SnapshotElement } from './types';

/**
 * Playwright + Chromium 기반 브라우저 엔진.
 * - 앱(Electron)과 분리된 별도 Chromium 프로세스에서 실행되고, 영구 프로필을 쓰지 않는다(종료 시 쿠키·저장소 소멸).
 * - 모든 네트워크 요청은 정책(policy.ts)으로 검사한다. 허용 오리진·허용 경로 밖 요청, 리다이렉트 대상, 팝업, 서비스 워커를 차단한다.
 * - 모델이 준 문자열을 페이지에서 실행하지 않는다. 조작은 스냅샷이 부여한 요소 참조 ID 로만 한다.
 * - 사용자 제어권 인수 중에는 어떤 조작도 받지 않는다. 반환 시 기존 참조를 폐기하고 세대를 올린다.
 */

export interface BrowserEngineOptions {
  allowedOrigin: string;
  downloadDir: string;
  headless: boolean;
  /** 도구 1회 실행 제한 시간(ms) */
  actionTimeoutMs: number;
  executablePath?: string;
  /** 차단된 요청 기록(시험·감사용). URL 은 오리진+경로만 남긴다. */
  onBlocked?: (info: { url: string; reason: string }) => void;
  /** 기관별 허용 범위. 없으면 M1 모의 LMS 정책을 쓴다. */
  policy?: BrowserAccessPolicy;
}

interface AriaNode {
  role?: string;
  name?: string;
  text?: string;
  ref?: string;
  url?: string;
  children?: Array<AriaNode | string>;
}

export type LoginResult =
  | { ok: true; reason: 'ok' }
  | { ok: false; reason: 'credentials' }
  | { ok: false; reason: 'navigation' | 'session'; message: string };

export function loginFailureMessage(r: Exclude<LoginResult, { ok: true }>): string {
  return r.reason === 'credentials' ? '로그인 실패: 자격증명 오류' : `로그인 실패: ${r.message}`;
}

const INTERACTIVE = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'searchbox', 'menuitem', 'tab', 'switch', 'option']);
const MAX_TEXT = 4000;
const MAX_ELEMENTS = 120;
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;

export class BrowserEngine {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private state: EngineState = 'closed';
  private generation = 0;
  private refs = new Map<string, { generation: number; role: string; name: string }>();
  private refSeq = 0;
  private blocked: Array<{ url: string; reason: string }> = [];
  private redirectBlocked = false;
  private closedByEngine = false;
  /** 승인 계층이 발급한 1회용 상태 변경 허가. 클릭·로그인 직전에 소비한다. */
  private stateGrant: string | null = null;

  constructor(private readonly o: BrowserEngineOptions) {}

  private access(): BrowserAccessPolicy {
    return this.o.policy ?? m1AccessPolicy(this.o.allowedOrigin);
  }

  getState(): EngineState {
    return this.state;
  }

  blockedRequests(): ReadonlyArray<{ url: string; reason: string }> {
    return this.blocked;
  }

  currentUrl(): string {
    return this.page?.url() ?? '';
  }

  /** 참조 ID 를 다시 만들지 않고 현재 문서 제목만 읽는다(승인 대상 표시용). */
  async pageTitle(): Promise<string> {
    const page = this.requireAgent();
    return this.scrub((await page.title()).slice(0, 120));
  }

  async launch(): Promise<void> {
    if (this.browser) return;
    this.closedByEngine = false;
    this.browser = await chromium.launch({ headless: this.o.headless, ...(this.o.executablePath ? { executablePath: this.o.executablePath } : {}) });
    this.context = await this.browser.newContext({
      acceptDownloads: true,
      serviceWorkers: 'block',
      permissions: [],
      viewport: { width: 1200, height: 860 },
    });
    this.context.setDefaultTimeout(this.o.actionTimeoutMs);
    this.context.setDefaultNavigationTimeout(this.o.actionTimeoutMs);
    await this.context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      const d = this.access().decideRequest(url, request.method());
      if (!d.allowed) {
        this.noteBlocked(url, d.reason ?? '차단');
        return route.abort('blockedbyclient');
      }
      if (!url.startsWith('http:') && !url.startsWith('https:')) return route.continue();
      try {
        // 리다이렉트를 따라가기 전에 Location 을 검사한다. 허용되지 않은 대상에는 요청을 보내지 않는다.
        const response = await route.fetch({ maxRedirects: 0 });
        const location = response.headers()['location'];
        if (response.status() >= 300 && response.status() < 400 && location) {
          const next = new URL(location, url).toString();
          const nextDecision = this.access().decideRequest(next, 'GET');
          if (!nextDecision.allowed) {
            this.noteBlocked(next, nextDecision.reason ?? '리다이렉트 대상 차단');
            this.redirectBlocked = true;
            return route.abort('blockedbyclient');
          }
        }
        return route.fulfill({ response });
      } catch {
        return route.abort('failed');
      }
    });
    this.redirectBlocked = false;
    this.page = await this.context.newPage();
    // 팝업·새 창은 허용하지 않는다.
    this.page.on('popup', (p) => {
      this.noteBlocked(p.url(), '팝업 차단');
      void p.close().catch(() => undefined);
    });
    this.context.on('page', (p) => {
      if (p !== this.page) {
        this.noteBlocked(p.url(), '새 창 차단');
        void p.close().catch(() => undefined);
      }
    });
    // 페이지가 띄우는 대화상자는 자동으로 닫는다(에이전트가 대화상자를 승인하지 않는다).
    this.page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    this.browser.on('disconnected', () => {
      if (!this.closedByEngine) this.reset();
    });
    this.state = 'agent';
    this.generation += 1;
  }

  async close(): Promise<void> {
    this.closedByEngine = true;
    const b = this.browser;
    this.reset();
    if (b) await b.close().catch(() => undefined);
  }

  private reset(): void {
    this.browser = null;
    this.context = null;
    this.page = null;
    this.state = 'closed';
    this.refs.clear();
    this.generation += 1;
  }

  private noteBlocked(url: string, reason: string): void {
    let safe = url;
    try {
      const u = new URL(url);
      safe = `${u.origin}${u.pathname}`;
    } catch {
      /* 원문 유지 안 함 */
      safe = '(해석 불가 URL)';
    }
    const item = { url: safe.slice(0, 200), reason };
    this.blocked.push(item);
    this.o.onBlocked?.(item);
  }

  private requireAgent(): Page {
    if (!this.page || this.state === 'closed') throw new BrowserEngineError('not_running', '브라우저가 실행되어 있지 않습니다');
    if (this.state === 'user') throw new BrowserEngineError('user_control', '사용자가 브라우저 제어권을 가지고 있어 에이전트 조작이 중지되었습니다');
    return this.page;
  }

  /** 사용자 제어권 인수: 이후 에이전트 조작을 모두 거부하고 진행 중 작업을 취소할 수 있도록 참조를 폐기한다. */
  takeOver(): void {
    if (this.state === 'closed') throw new BrowserEngineError('not_running', '브라우저가 실행되어 있지 않습니다');
    this.state = 'user';
    this.refs.clear();
    this.generation += 1;
  }

  /** 제어권 반환: 기존 화면 참조를 폐기하고 새 세대로 시작한다. 호출자는 새 스냅샷을 떠야 한다. */
  releaseToAgent(): void {
    if (this.state !== 'user') return;
    this.state = 'agent';
    this.refs.clear();
    this.generation += 1;
  }

  /** 진행 중 동작을 끊기 위해 세대를 올린다(일시정지·중단 시 호출). 대기 중인 도구는 다음 검사에서 stale 로 실패한다. */
  invalidate(): void {
    this.refs.clear();
    this.generation += 1;
  }

  /**
   * 일시정지·중단 시 진행 중 탐색을 끊는다. 사용자 제어권 인수 중에는 화면을 유지해야 하므로 호출하지 않는다.
   * 요청이 이미 서버에 도달해 처리된 상태 변경은 되돌리지 않으며, 호출자가 LMS 를 재조회한다.
   */
  async interrupt(): Promise<void> {
    this.invalidate();
    const page = this.page;
    if (!page || this.state !== 'agent') return;
    await page.goto('about:blank').catch(() => undefined);
  }

  async navigate(path: unknown): Promise<void> {
    const page = this.requireAgent();
    let target: string;
    try {
      target = this.access().resolveNavigation(path);
    } catch (e) {
      throw new BrowserEngineError('blocked_navigation', (e as Error).message);
    }
    try {
      const res = await page.goto(target, { waitUntil: 'domcontentloaded' });
      // 리다이렉트로 허용 범위 밖에 도달하면 즉시 되돌린다.
      const after = this.access().decideRequest(page.url());
      if (!after.allowed && page.url() !== 'about:blank') {
        this.noteBlocked(page.url(), '리다이렉트 대상 차단');
        await page.goto('about:blank').catch(() => undefined);
        throw new BrowserEngineError('blocked_navigation', '리다이렉트 대상이 허용 범위 밖입니다');
      }
      if (res && res.status() >= 500) throw new BrowserEngineError('browser_error', `서버 오류 HTTP ${res.status()}`);
    } catch (e) {
      if (e instanceof BrowserEngineError) throw e;
      if (this.redirectBlocked) {
        this.redirectBlocked = false;
        throw new BrowserEngineError('blocked_navigation', '리다이렉트 대상이 허용 범위 밖입니다');
      }
      throw this.wrap(e);
    }
    this.refs.clear();
    this.generation += 1;
  }

  private wrap(e: unknown): BrowserEngineError {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Timeout/i.test(msg)) return new BrowserEngineError('timeout', '브라우저 작업 시간 초과');
    if (/closed|Target page/i.test(msg)) return new BrowserEngineError('browser_error', '브라우저가 닫혔습니다');
    if (/blockedbyclient|ERR_BLOCKED/i.test(msg)) return new BrowserEngineError('blocked_navigation', '허용되지 않은 요청이 차단되었습니다');
    return new BrowserEngineError('browser_error', '브라우저 작업 실패');
  }

  /** 현재 화면의 접근성 트리 + 텍스트 요약. 비밀번호 입력란의 값은 절대 포함하지 않는다. */
  async snapshot(): Promise<PageSnapshot> {
    const page = this.requireAgent();
    const gen = this.generation;
    try {
      await this.maskPasswords(page);
      const tree = (await page.locator('body').ariaSnapshotJSON({ mode: 'ai' })) as AriaNode[];
      const text = await this.visibleTextOf(page);
      const elements: SnapshotElement[] = [];
      const lines: string[] = [];
      this.refs.clear();
      const walk = (nodes: Array<AriaNode | string>): void => {
        for (const n of nodes) {
          if (typeof n === 'string') {
            if (n.trim()) lines.push(n.trim());
            continue;
          }
          const role = n.role ?? 'generic';
          const name = (n.name ?? '').slice(0, 120);
          if (n.text && n.text.trim()) lines.push(n.text.trim());
          if (INTERACTIVE.has(role) && elements.length < MAX_ELEMENTS) {
            this.refSeq += 1;
            const ref = `e${this.refSeq}`;
            this.refs.set(ref, { generation: gen, role, name });
            // 원래 Playwright 참조를 우리 참조로 바꿔 저장한다(세대 검사용).
            if (n.ref) this.pwRef.set(ref, n.ref);
            const shown = role === 'textbox' && n.text ? this.shownValue.get(n.text) : undefined;
            elements.push({
              ref,
              role,
              name: this.scrub(name),
              ...(shown !== undefined ? { value: shown.slice(0, 80) } : {}),
              ...(n.url ? { href: n.url.slice(0, 200) } : {}),
            });
          }
          if (n.children) walk(n.children);
        }
      };
      walk(tree);
      if (gen !== this.generation) throw new BrowserEngineError('aborted', '스냅샷 도중 상태가 변경되었습니다');
      const joined = this.scrub((lines.join(' | ') || text).slice(0, MAX_TEXT));
      return {
        generation: gen,
        url: this.safeUrl(page.url()),
        title: this.scrub((await page.title()).slice(0, 120)),
        text: joined,
        elements,
        truncated: elements.length >= MAX_ELEMENTS || (lines.join(' | ') || text).length > MAX_TEXT,
      };
    } catch (e) {
      if (e instanceof BrowserEngineError) throw e;
      throw this.wrap(e);
    }
  }

  private pwRef = new Map<string, string>();

  /**
   * 접근성 트리에는 입력란의 현재 값이 그대로 나온다. 비밀번호 입력란의 값은 어떤 경우에도 스냅샷에 넣지 않고,
   * 일반 입력란의 값은 앱이 DOM 에서 직접 읽은 값만 표시한다(토큰 -> 실제 값 대응표).
   */
  private shownValue = new Map<string, string>();

  private async maskPasswords(page: Page): Promise<void> {
    this.shownValue.clear();
    const values = await page.locator('input:not([type=password]):not([type=hidden]), textarea').evaluateAll((els) =>
      els.map((el) => (el as unknown as { value: string }).value).filter((v) => typeof v === 'string' && v.length > 0),
    );
    for (const v of values) this.shownValue.set(v, v);
    // 비밀번호 값은 트리에 남더라도 표시 대상에서 제외된다(shownValue 에 없으므로 value 를 붙이지 않는다).
    this.passwordValues = await page.locator('input[type=password]').evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value).filter((v) => v.length > 0));
  }

  private passwordValues: string[] = [];

  /** 텍스트에서 현재 비밀번호 입력값을 제거한다(방어적 이중 처리). */
  private scrub(text: string): string {
    let out = text;
    for (const v of this.passwordValues) if (v) out = out.split(v).join('[비밀번호 숨김]');
    return out;
  }

  /** 앱 내부 판정용 화면 텍스트(모델에 보내지 않는다). 비밀번호 입력란 값은 innerText 에 포함되지 않는다. */
  async visibleText(): Promise<string> {
    await this.maskPasswords(this.requireAgent());
    return this.scrub(await this.visibleTextOf(this.requireAgent()));
  }

  private async visibleTextOf(page: Page): Promise<string> {
    const t = await page.locator('body').innerText();
    return t.replace(/\s+/g, ' ').slice(0, MAX_TEXT);
  }

  private safeUrl(url: string): string {
    try {
      const u = new URL(url);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '';
    }
  }

  private locatorFor(ref: unknown): { locator: Locator; role: string; name: string } {
    const page = this.requireAgent();
    if (typeof ref !== 'string' || !/^e\d{1,6}$/.test(ref)) throw new BrowserEngineError('unknown_ref', '요소 참조 형식이 올바르지 않습니다');
    const meta = this.refs.get(ref);
    const pw = this.pwRef.get(ref);
    if (!meta || !pw) throw new BrowserEngineError('unknown_ref', '알 수 없는 요소 참조입니다. 먼저 화면 구조를 확인하세요');
    if (meta.generation !== this.generation) throw new BrowserEngineError('stale_ref', '화면이 바뀌어 요소 참조가 만료되었습니다. 화면 구조를 다시 확인하세요');
    return { locator: page.locator(`aria-ref=${pw}`), role: meta.role, name: meta.name };
  }

  /** 요소의 현재 상태를 앱이 직접 읽는다(승인 대상 확인, 비밀번호 여부 판정에 사용). */
  async describe(ref: unknown): Promise<{ role: string; name: string; isPassword: boolean; tag: string; formAction: string | null; href: string | null }> {
    const { locator, role, name } = this.locatorFor(ref);
    try {
      const info = await locator.evaluate((node) => {
        const el = node as unknown as {
          tagName: string;
          type?: string;
          closest(sel: string): { getAttribute(n: string): string | null } | null;
          getAttribute(n: string): string | null;
        };
        const form = el.closest('form');
        return {
          isPassword: el.tagName === 'INPUT' && el.type === 'password',
          tag: el.tagName.toLowerCase(),
          formAction: form ? form.getAttribute('action') : null,
          href: el.tagName === 'A' ? el.getAttribute('href') : null,
        };
      });
      return { role, name, isPassword: info.isPassword, tag: info.tag, formAction: info.formAction, href: info.href };
    } catch (e) {
      throw this.wrap(e);
    }
  }

  async click(ref: unknown): Promise<void> {
    const page = this.requireAgent();
    const { locator } = this.locatorFor(ref);
    const info = await this.describe(ref);
    if (isStateChangingClick(info)) {
      const title = (await this.pageTitle()).replace(/ - 모의 LMS$/, '');
      this.consumeGrant(`${this.currentUrl()}|${info.role}|${info.name}|${info.formAction ?? ''}|${title}`);
    }
    const gen = this.generation;
    try {
      await locator.click();
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      const after = this.access().decideRequest(page.url());
      if (!after.allowed && page.url() !== 'about:blank') {
        this.noteBlocked(page.url(), '클릭 후 이동 대상 차단');
        await page.goto('about:blank').catch(() => undefined);
        throw new BrowserEngineError('blocked_navigation', '이동 대상이 허용 범위 밖입니다');
      }
    } catch (e) {
      if (e instanceof BrowserEngineError) throw e;
      throw this.wrap(e);
    }
    if (gen === this.generation) {
      this.refs.clear();
      this.generation += 1;
    }
  }

  async fill(ref: unknown, value: unknown): Promise<void> {
    this.requireAgent();
    const { locator } = this.locatorFor(ref);
    if (typeof value !== 'string' || value.length > 200) throw new BrowserEngineError('invalid_argument', '입력 값은 200자 이하 문자열이어야 합니다');
    const info = await this.describe(ref);
    if (info.isPassword) throw new BrowserEngineError('sensitive_screen', '비밀번호 입력란은 일반 입력 도구로 채울 수 없습니다');
    if (info.tag !== 'input' && info.tag !== 'textarea') throw new BrowserEngineError('invalid_argument', '입력 가능한 요소가 아닙니다');
    try {
      await locator.fill(value);
    } catch (e) {
      throw this.wrap(e);
    }
  }

  async scroll(direction: unknown, amount: unknown): Promise<void> {
    const page = this.requireAgent();
    if (direction !== 'down' && direction !== 'up') throw new BrowserEngineError('invalid_argument', '스크롤 방향은 down 또는 up 이어야 합니다');
    const px = typeof amount === 'number' && Number.isFinite(amount) ? Math.max(50, Math.min(2000, Math.floor(amount))) : 600;
    try {
      await page.mouse.wheel(0, direction === 'down' ? px : -px);
    } catch (e) {
      throw this.wrap(e);
    }
  }

  async query(role: unknown, name: unknown): Promise<SnapshotElement[]> {
    const snap = await this.snapshot();
    const r = typeof role === 'string' ? role : '';
    const n = typeof name === 'string' ? name.toLowerCase() : '';
    return snap.elements.filter((e) => (!r || e.role === r) && (!n || e.name.toLowerCase().includes(n)));
  }

  /** 화면 캡처. 자격증명이 입력되는 화면(로그인)은 캡처하지 않는다. */
  async screenshot(): Promise<Buffer> {
    const page = this.requireAgent();
    if (this.access().isSensitiveUrl(page.url()) || (await page.locator('input[type=password]').count()) > 0) {
      throw new BrowserEngineError('sensitive_screen', '인증정보가 입력되는 화면은 캡처하지 않습니다');
    }
    try {
      return await page.screenshot({ type: 'png', fullPage: false });
    } catch (e) {
      throw this.wrap(e);
    }
  }

  /** 페이지에 특정 문구가 있는지 앱이 직접 확인한다(모델의 주장과 무관). */
  async pageContains(text: string): Promise<boolean> {
    const page = this.requireAgent();
    const body = await page.locator('body').innerText();
    if (this.passwordValues.some((v) => v && text.includes(v))) return false;
    return body.includes(text);
  }

  /** 사용자 승인 직후 한 번만 쓸 수 있는 상태 변경 허가를 기록한다. */
  grantStateChange(fingerprint: string): void {
    this.stateGrant = fingerprint;
  }

  clearStateGrant(): void {
    this.stateGrant = null;
  }

  private consumeGrant(expected: string): void {
    const got = this.stateGrant;
    this.stateGrant = null;
    if (!got || got !== expected) throw new BrowserEngineError('aborted', '유효한 사용자 승인이 없어 상태 변경을 실행하지 않았습니다');
  }

  /** 나의 강의실 표를 과정 ID 기준으로 읽는다. 모델 응답은 사용하지 않는다. */
  async readClassroom(): Promise<Array<{ courseId: string; title: string; progress: number; completed: boolean }>> {
    const page = this.requireAgent();
    const rows = await page.locator('table tbody tr').evaluateAll((trs) =>
      trs.map((tr) => {
        const row = tr as unknown as { querySelector(sel: string): { getAttribute(n: string): string | null; textContent: string | null } | null; querySelectorAll(sel: string): ArrayLike<{ textContent: string | null }> };
        const link = row.querySelector('a[href^="/learn/"]');
        const href = link?.getAttribute('href') ?? '';
        const id = /^\/learn\/([A-Z]-\d{3})$/.exec(href)?.[1] ?? '';
        const cells = Array.from(row.querySelectorAll('td')).map((c) => (c.textContent ?? '').trim());
        const progress = Number.parseInt((cells[1] ?? '').replace('%', ''), 10);
        return { courseId: id, title: (link?.textContent ?? cells[0] ?? '').trim(), progress: Number.isFinite(progress) ? progress : -1, completed: cells[2] === '이수' };
      }),
    );
    return rows.filter((r) => r.courseId);
  }

  /** 이수증 링크만 눌러 다운로드한다. 신청 버튼 등 다른 요소는 클릭하지 않는다. 허용 오리진의 PDF 만 저장한다. */
  async download(ref: unknown): Promise<DownloadRecord> {
    const page = this.requireAgent();
    const info = await this.describe(ref);
    const href = info.href ?? '';
    let certPath = '';
    try {
      certPath = new URL(href, page.url()).pathname;
    } catch {
      certPath = '';
    }
    if (info.role !== 'link' || !info.name.includes('이수증') || !/^\/certificate\/[A-Z]-\d{3}$/.test(certPath)) {
      throw new BrowserEngineError('download_failed', '이수증 링크만 내려받을 수 있습니다');
    }
    const { locator } = this.locatorFor(ref);
    await mkdir(this.o.downloadDir, { recursive: true });
    let dl: Download;
    try {
      [dl] = await Promise.all([page.waitForEvent('download', { timeout: this.o.actionTimeoutMs }), locator.click()]);
    } catch (e) {
      throw new BrowserEngineError('download_failed', this.wrap(e).code === 'timeout' ? '다운로드가 시작되지 않았습니다' : '다운로드 실패');
    }
    const url = dl.url();
    if (!this.access().decideRequest(url).allowed) {
      await dl.cancel().catch(() => undefined);
      throw new BrowserEngineError('download_failed', '허용되지 않은 위치의 다운로드를 차단했습니다');
    }
    const suggested = basename(dl.suggestedFilename()).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!/\.pdf$/i.test(suggested)) {
      await dl.cancel().catch(() => undefined);
      throw new BrowserEngineError('download_failed', 'PDF 파일만 내려받을 수 있습니다');
    }
    const target = join(this.o.downloadDir, `${Date.now()}-${suggested}`);
    await dl.saveAs(target);
    const size = (await stat(target)).size;
    if (size > MAX_DOWNLOAD_BYTES) throw new BrowserEngineError('download_failed', '파일 크기 상한을 초과했습니다');
    const head = (await readFile(target)).subarray(0, 5).toString('latin1');
    const cert = /\/certificate\/([A-Z]-\d{3})$/.exec(new URL(url).pathname);
    return { fileName: suggested, path: target, bytes: size, isPdf: head === '%PDF-', courseId: cert?.[1] ?? null };
  }

  /**
   * 로그인 전용: 앱이 보관한 가상 자격증명을 직접 입력한다. 값은 호출자에게 돌려주지 않는다.
   * 일반 fill 도구와 달리 비밀번호 입력란에 쓸 수 있는 유일한 경로다.
   */
  async loginWith(creds: { userId: string; password: string }): Promise<LoginResult> {
    const page = this.requireAgent();
    const cleanup: Array<() => void> = [];
    try {
      if (new URL(page.url()).pathname !== '/login') throw new BrowserEngineError('invalid_argument', '로그인 화면이 아닙니다');
      this.consumeGrant(loginApprovalFingerprint(this.currentUrl()));
      const user = page.locator('input[name=user]');
      const pass = page.locator('input[type=password]');
      await user.fill(creds.userId);
      await pass.fill(creds.password);

      const timeout = this.o.actionTimeoutMs;
      const isLoginPost = (req: Request): boolean => {
        try {
          const u = new URL(req.url());
          return u.origin === new URL(this.o.allowedOrigin).origin && u.pathname === '/login' && req.method() === 'POST';
        } catch {
          return false;
        }
      };

      // 현재 로그인 화면의 domcontentloaded 는 이미 끝나 있으므로, 제출 응답과 이후 페이지 전환을 따로 기다린다.
      let loginRequest: Request | null = null;
      let resolvePost!: (r: Response) => void;
      let rejectPost!: (e: Error) => void;
      let resolveNext!: (r: Response) => void;
      let rejectNext!: (e: Error) => void;
      const post = new Promise<Response>((resolve, reject) => {
        resolvePost = resolve;
        rejectPost = reject;
      });
      const next = new Promise<Response>((resolve, reject) => {
        resolveNext = resolve;
        rejectNext = reject;
      });
      let resolveFrame!: () => void;
      const frame = new Promise<void>((resolve) => {
        resolveFrame = resolve;
      });
      void post.catch(() => undefined);
      void next.catch(() => undefined);

      const onResponse = (r: Response): void => {
        const req = r.request();
        if (isLoginPost(req)) {
          loginRequest = req;
          resolvePost(r);
        } else if (loginRequest && req.redirectedFrom() === loginRequest) {
          resolveNext(r);
        }
      };
      const onFailed = (req: Request): void => {
        if (isLoginPost(req)) rejectPost(new BrowserEngineError('browser_error', '로그인 요청 실패: 로그인 응답을 받지 못했습니다'));
        else if (loginRequest && req.redirectedFrom() === loginRequest) {
          rejectNext(new BrowserEngineError('browser_error', '로그인 후 페이지 전환 오류: 이동 대상 화면을 열지 못했습니다'));
        }
      };
      const onFrame = (f: Frame): void => {
        if (f === page.mainFrame()) resolveFrame();
      };
      page.on('response', onResponse);
      page.on('requestfailed', onFailed);
      page.on('framenavigated', onFrame);
      cleanup.push(() => {
        page.off('response', onResponse);
        page.off('requestfailed', onFailed);
        page.off('framenavigated', onFrame);
      });

      const wait = async <T>(promise: Promise<T>, message: string): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new BrowserEngineError('timeout', message)), timeout);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      };

      await page.locator('button[type=submit]').click();
      const response = await wait(post, '로그인 시간 초과');
      const status = response.status();
      this.refs.clear();
      this.generation += 1;

      if (status === 401 || status === 403) {
        await wait(frame, '로그인 시간 초과').catch(() => undefined);
        return { ok: false, reason: 'credentials' };
      }
      if (status < 300 || status >= 400) {
        return { ok: false, reason: 'navigation', message: `로그인 후 페이지 전환 오류: 로그인 응답 HTTP ${status}` };
      }

      let destination: Response;
      try {
        destination = await wait(next, '로그인 시간 초과');
        await wait(frame, '로그인 시간 초과');
      } catch (e) {
        if (e instanceof BrowserEngineError && e.code === 'timeout') {
          return { ok: false, reason: 'navigation', message: '로그인 후 페이지 전환 오류: 시간 초과' };
        }
        if (e instanceof BrowserEngineError) return { ok: false, reason: 'navigation', message: e.message };
        throw e;
      }
      await page.waitForLoadState('domcontentloaded', { timeout });

      const current = new URL(page.url());
      const allowed = this.access().decideRequest(page.url());
      if (!allowed.allowed || current.origin !== new URL(this.o.allowedOrigin).origin) {
        return { ok: false, reason: 'navigation', message: '로그인 후 페이지 전환 오류: 허용되지 않은 화면으로 이동했습니다' };
      }
      if (current.pathname === '/login') {
        return { ok: false, reason: 'session', message: '로그인 세션 확인 실패: 로그인 화면으로 돌아왔습니다' };
      }
      if (destination.status() < 200 || destination.status() >= 300) {
        return { ok: false, reason: 'navigation', message: `로그인 후 페이지 전환 오류: 이동 대상 HTTP ${destination.status()}` };
      }

      // 현재 화면을 바꾸지 않고 같은 브라우저 세션으로 보호된 화면을 요청해 세션을 확인한다.
      const context = this.context;
      if (!context) throw new BrowserEngineError('not_running', '브라우저가 실행되어 있지 않습니다');
      const cookies = await context.cookies(this.o.allowedOrigin);
      if (!cookies.some((c) => c.name === 'lms_sid' && c.value.length > 0)) {
        return { ok: false, reason: 'session', message: '로그인 세션 확인 실패: 세션이 없습니다' };
      }
      const session = await context.request.get(`${this.o.allowedOrigin}/my`, { maxRedirects: 0, timeout });
      try {
        if (session.status() >= 300 && session.status() < 400) {
          return { ok: false, reason: 'session', message: '로그인 세션 확인 실패: 서버가 세션을 인정하지 않았습니다' };
        }
        if (session.status() !== 200) {
          return { ok: false, reason: 'session', message: `로그인 세션 확인 실패: HTTP ${session.status()}` };
        }
      } finally {
        await session.dispose();
      }
      this.refs.clear();
      this.generation += 1;
      return { ok: true, reason: 'ok' };
    } catch (e) {
      if (e instanceof BrowserEngineError) {
        if (e.code === 'timeout') throw new BrowserEngineError('timeout', '로그인 시간 초과');
        throw e;
      }
      const wrapped = this.wrap(e);
      if (wrapped.code === 'timeout') throw new BrowserEngineError('timeout', '로그인 시간 초과');
      throw wrapped;
    } finally {
      for (const fn of cleanup) fn();
      await this.clearPasswordIfPresent(page);
    }
  }

  /** 로그인 화면의 비밀번호 입력란이 남아 있을 때만 값을 지운다. 없는 입력란을 기다리지 않는다. */
  private async clearPasswordIfPresent(page: Page): Promise<void> {
    const pass = page.locator('input[type=password]');
    if ((await pass.count()) === 0) return;
    await pass.first().fill('', { timeout: 1_000 }).catch(() => undefined);
  }

  /** 세션이 있는지만 확인한다. 로그인하거나 신청 여부를 판정하지 않는다. */
  async hasSession(): Promise<boolean> {
    await this.navigate('/my');
    const u = new URL(this.currentUrl());
    return u.origin === new URL(this.o.allowedOrigin).origin && u.pathname === '/my';
  }

  private requireUser(): Page {
    if (!this.page || this.state === 'closed') throw new BrowserEngineError('not_running', '브라우저가 실행되어 있지 않습니다');
    if (this.state !== 'user') throw new BrowserEngineError('invalid_argument', '사용자 제어권에서만 직접 조작할 수 있습니다');
    return this.page;
  }

  /** 사용자가 제어권을 가진 동안의 이동. 에이전트 도구는 이 경로를 쓰지 않는다. */
  async userNavigate(path: unknown): Promise<void> {
    const page = this.requireUser();
    let target: string;
    try {
      target = this.access().resolveNavigation(path);
    } catch (e) {
      throw new BrowserEngineError('blocked_navigation', (e as Error).message);
    }
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded' });
      const after = this.access().decideRequest(page.url());
      if (!after.allowed && page.url() !== 'about:blank') {
        this.noteBlocked(page.url(), '사용자 이동 대상 차단');
        await page.goto('about:blank').catch(() => undefined);
        throw new BrowserEngineError('blocked_navigation', '이동 대상이 허용 범위 밖입니다');
      }
    } catch (e) {
      if (e instanceof BrowserEngineError) throw e;
      if (this.redirectBlocked) {
        this.redirectBlocked = false;
        throw new BrowserEngineError('blocked_navigation', '리다이렉트 대상이 허용 범위 밖입니다');
      }
      throw this.wrap(e);
    }
    this.refs.clear();
    this.generation += 1;
  }

  /** 사용자가 로그인 화면에서 직접 입력한다. 값은 호출자에게 돌려주지 않는다. */
  async userFill(selector: string, value: string): Promise<void> {
    const page = this.requireUser();
    if (typeof selector !== 'string' || selector.length === 0 || selector.length > 120) {
      throw new BrowserEngineError('invalid_argument', '입력 대상이 올바르지 않습니다');
    }
    if (typeof value !== 'string' || value.length > 80) throw new BrowserEngineError('invalid_argument', '입력 값이 올바르지 않습니다');
    try {
      await page.locator(selector).fill(value);
    } catch (e) {
      throw this.wrap(e);
    }
  }

  async userClick(selector: string): Promise<void> {
    const page = this.requireUser();
    if (typeof selector !== 'string' || selector.length === 0 || selector.length > 120) {
      throw new BrowserEngineError('invalid_argument', '클릭 대상이 올바르지 않습니다');
    }
    try {
      await page.locator(selector).click();
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      const after = this.access().decideRequest(page.url());
      if (!after.allowed && page.url() !== 'about:blank') {
        this.noteBlocked(page.url(), '사용자 클릭 후 이동 대상 차단');
        await page.goto('about:blank').catch(() => undefined);
        throw new BrowserEngineError('blocked_navigation', '이동 대상이 허용 범위 밖입니다');
      }
    } catch (e) {
      if (e instanceof BrowserEngineError) throw e;
      throw this.wrap(e);
    }
    this.refs.clear();
    this.generation += 1;
  }

  async hasPasswordField(): Promise<boolean> {
    const page = this.page;
    if (!page || this.state === 'closed') return false;
    return (await page.locator('input[type=password]').count()) > 0;
  }

  async countSelector(selector: string): Promise<number> {
    const page = this.page;
    if (!page || this.state === 'closed') return 0;
    return page.locator(selector).count();
  }

  async readAttribute(selector: string, name: string): Promise<string | null> {
    const page = this.requireAgent();
    const loc = page.locator(selector).first();
    if ((await loc.count()) === 0) return null;
    return loc.getAttribute(name);
  }

  screenGeneration(): number {
    return this.generation;
  }

  /** 시험용: 현재 페이지에서 요청을 보내 정책이 메서드·오리진을 막는지 확인한다. */
  async probeFetch(url: string, method: string): Promise<void> {
    const page = this.requireAgent();
    await page.evaluate(
      async ({ target, verb }) => {
        try {
          await fetch(target, { method: verb, mode: 'cors' });
        } catch {
          /* 정책 차단 또는 네트워크 실패 */
        }
      },
      { target: url, verb: method },
    );
  }

  /** 시험용: 절대 URL 이동을 시도해 허용 범위 밖이면 차단한다. */
  async probeNavigate(url: string): Promise<void> {
    const page = this.requireAgent();
    const d = this.access().decideRequest(url, 'GET');
    if (!d.allowed) {
      this.noteBlocked(url, d.reason ?? '차단');
      throw new BrowserEngineError('blocked_navigation', d.reason ?? '허용되지 않은 경로');
    }
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    const after = this.access().decideRequest(page.url(), 'GET');
    if (!after.allowed && page.url() !== 'about:blank') {
      this.noteBlocked(page.url(), '이동 대상 차단');
      await page.goto('about:blank').catch(() => undefined);
      throw new BrowserEngineError('blocked_navigation', '이동 대상이 허용 범위 밖입니다');
    }
  }

  /** 화면에 보이는 표를 DOM 기준으로 읽는다. 모델 응답은 사용하지 않는다. */
  async readVisibleTables(): Promise<Array<Array<Array<{ text: string; href: string | null }>>>> {
    const page = this.requireAgent();
    return page.locator('table').evaluateAll((tables) =>
      tables.map((table) => {
        const rows = Array.from((table as unknown as { querySelectorAll(sel: string): ArrayLike<{ querySelectorAll(sel: string): ArrayLike<{ textContent: string | null; querySelector(sel: string): { getAttribute(n: string): string | null } | null }> }> }).querySelectorAll('tbody tr'));
        return rows.map((tr) =>
          Array.from(tr.querySelectorAll('td')).map((cell) => ({
            text: (cell.textContent ?? '').trim(),
            href: cell.querySelector('a')?.getAttribute('href') ?? null,
          })),
        );
      }),
    );
  }
}
