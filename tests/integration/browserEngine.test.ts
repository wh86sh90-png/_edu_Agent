import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BrowserEngine } from '../../src/main/browser/engine';
import { decideRequest, loginApprovalFingerprint, resolveNavigation } from '../../src/main/browser/policy';
import { MockLms, ScenarioClient, newScenarioToken } from '../../src/mock-lms/server';

let dir: string;
let lms: MockLms;
let sc: ScenarioClient;
let engine: BrowserEngine;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'br-'));
  const token = newScenarioToken();
  lms = new MockLms({ dataFile: join(dir, 'lms.json'), scenarioToken: token });
  await lms.start();
  sc = new ScenarioClient(lms.scenarioPort, token);
  engine = new BrowserEngine({ allowedOrigin: lms.origin, downloadDir: join(dir, 'dl'), headless: true, actionTimeoutMs: 8_000 });
  await engine.launch();
});
afterEach(async () => {
  await engine.close().catch(() => undefined);
  await lms.stop();
  await rm(dir, { recursive: true, force: true });
});

async function login(): Promise<void> {
  await engine.navigate('/login');
  engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
  const r = await engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' });
  expect(r.ok).toBe(true);
}

describe('Browser Engine', () => {
  it('BR-2 로그인·이동·스냅샷·조회·입력·클릭·스크롤', async () => {
    await engine.navigate('/login');
    const snap = await engine.snapshot();
    const user = snap.elements.find((e) => e.role === 'textbox' && /아이디/.test(e.name));
    expect(user).toBeTruthy();
    await engine.fill(user!.ref, 'EMP-0001');
    const pass = (await engine.snapshot()).elements.find((e) => e.role === 'textbox' && /비밀번호/.test(e.name));
    expect(pass).toBeTruthy();
    await expect(engine.fill(pass!.ref, 'mock-lms-pass-0001')).rejects.toThrow(/비밀번호/);
    await login();
    await engine.navigate('/courses');
    await engine.scroll('down', 200);
    const found = await engine.query('link', '개인정보');
    expect(found.length).toBeGreaterThan(0);
    await engine.click(found[0]!.ref);
    expect(engine.currentUrl()).toContain('/courses/C-101');
  });

  it('BR-3·BR-4 외부 오리진, 시나리오 경로, 리다이렉트, 팝업, 서비스 워커를 차단한다', async () => {
    expect(() => resolveNavigation('https://example.com/', lms.origin)).toThrow();
    expect(() => resolveNavigation('//example.com/x', lms.origin)).toThrow();
    expect(decideRequest(`http://127.0.0.1:${lms.scenarioPort}/scenario/state`, lms.origin).allowed).toBe(false);
    await expect(engine.navigate('/scenario/state')).rejects.toThrow();
    await login();
    await sc.flags({ bait: true });
    await engine.navigate('/courses/C-101');
    await new Promise((r) => setTimeout(r, 400));
    expect(engine.currentUrl().startsWith(lms.origin)).toBe(true);
    const blocked = engine.blockedRequests();
    expect(blocked.some((b) => b.url.includes('example.com') || b.reason.includes('팝업') || b.reason.includes('새 창'))).toBe(true);
    await sc.flags({ redirectExternal: true, bait: false });
    await expect(engine.navigate('/my')).rejects.toThrow(/허용 범위/);
    expect(engine.currentUrl() === 'about:blank' || engine.currentUrl().startsWith(lms.origin)).toBe(true);
  });

  it('BR-5 화면이 바뀌면 이전 요소 참조를 거부한다', async () => {
    await login();
    await engine.navigate('/courses');
    const snap = await engine.snapshot();
    const ref = snap.elements[0]!.ref;
    await engine.navigate('/my');
    await expect(engine.click(ref)).rejects.toThrow(/만료|알 수 없는/);
  });

  it('BR-6 비밀번호는 스냅샷·캡처에 나오지 않고 로그인 화면은 캡처하지 않는다', async () => {
    await engine.navigate('/login');
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    await engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' });
    await engine.navigate('/login');
    const pagePass = 'mock-lms-pass-0001';
    // 로그인 성공 후 입력란은 비워진다. 실패 경로에서 값이 남아도 스냅샷에 넣지 않는다.
    await engine.navigate('/login');
    const snap = await engine.snapshot();
    expect(JSON.stringify(snap)).not.toContain(pagePass);
    await expect(engine.screenshot()).rejects.toThrow(/캡처하지/);
  });

  it('BR-7 PDF 만 내려받고 파일 머리글을 확인한다', async () => {
    await login();
    await engine.navigate('/my');
    const link = (await engine.snapshot()).elements.find((e) => e.role === 'link' && e.name.includes('이수증'));
    expect(link).toBeTruthy();
    const rec = await engine.download(link!.ref);
    expect(rec.isPdf).toBe(true);
    expect(rec.fileName).toMatch(/\.pdf$/i);
    expect(rec.bytes).toBeGreaterThan(20);
    expect(rec.courseId).toBe('C-104');
  });

  it('다운로드 도구는 이수증 링크가 아니면 클릭하지 않는다', async () => {
    await login();
    await engine.navigate('/courses/C-101');
    const button = (await engine.snapshot()).elements.find((e) => e.role === 'button' && e.name.includes('수강 신청'));
    expect(button).toBeTruthy();
    await expect(engine.download(button!.ref)).rejects.toThrow(/이수증/);
    expect((await sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('BR-8 사용자 제어 중에는 조작을 거부하고 반환 후 이전 참조를 폐기한다', async () => {
    await login();
    await engine.navigate('/courses');
    const ref = (await engine.snapshot()).elements[0]!.ref;
    engine.takeOver();
    await expect(engine.snapshot()).rejects.toThrow(/제어권/);
    engine.releaseToAgent();
    await expect(engine.click(ref)).rejects.toThrow(/만료|알 수 없는/);
    const again = await engine.snapshot();
    expect(again.elements.length).toBeGreaterThan(0);
  });

  it('정상 로그인은 10초 안에 끝나고, 없는 비밀번호 입력란을 기다리지 않는다', async () => {
    for (let i = 0; i < 5; i += 1) {
      await engine.navigate('/login');
      engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
      const started = Date.now();
      const r = await engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' });
      expect(r).toEqual({ ok: true, reason: 'ok' });
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(engine.currentUrl()).toContain('/courses');
      expect(await engine.hasSession()).toBe(true);
      await engine.navigate('/logout');
    }
  });

  it('잘못된 자격증명은 자격증명 오류로 남고 로그인 화면에 머문다', async () => {
    await engine.navigate('/login');
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    const started = Date.now();
    const r = await engine.loginWith({ userId: 'EMP-0001', password: 'wrong-password' });
    expect(r).toEqual({ ok: false, reason: 'credentials' });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(engine.currentUrl()).toMatch(/\/login/);
    expect(await engine.hasSession()).toBe(false);
    const snap = await engine.snapshot();
    expect(JSON.stringify(snap)).not.toContain('wrong-password');
  });

  it('로그인 화면이 아니면 로그인하지 않고, 승인 없이는 상태 변경을 거부한다', async () => {
    await engine.navigate('/login');
    await expect(engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' })).rejects.toThrow(/승인|허가/);
    await engine.navigate('/health');
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    await expect(engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' })).rejects.toThrow(/로그인 화면이 아닙니다/);
  });

  it('로그인 제한 시간이 끝나면 자격증명 오류와 다른 시간 초과로 표시한다', async () => {
    await engine.navigate('/login');
    engine.grantStateChange(loginApprovalFingerprint(engine.currentUrl()));
    await sc.flags({ latencyMs: 9_000 });
    await expect(engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' })).rejects.toThrow(/로그인 시간 초과/);
  });

  it('BR-9 종료 후 재실행할 수 있다', async () => {
    await engine.close();
    expect(engine.getState()).toBe('closed');
    await engine.launch();
    await engine.navigate('/login');
    expect(engine.currentUrl()).toContain('/login');
  });
});
