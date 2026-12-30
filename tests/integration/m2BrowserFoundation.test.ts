import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockPortalAProfile, mockPortalBProfile } from '../../src/main/m2/browser/profiles';
import { M2BrowserRuntime } from '../../src/main/m2/browser/runtime';
import { lookupMyRoomTool, searchCoursesTool } from '../../src/main/m2/browser/tools';
import { isM2LiveAllowed } from '../../src/main/m2/budget';
import { MockInstitution } from '../../src/mock-institution/server';
import { BlockedTargetServer } from '../../src/mock-institution/blockedTarget';
import type { InstitutionBrowserProfile } from '../../src/main/m2/browser/types';

let dir: string;
let portalA: MockInstitution;
let portalB: MockInstitution;
let blockedExternal: BlockedTargetServer;
let blockedLiveLike: BlockedTargetServer;
let runtime: M2BrowserRuntime;

function registerBoth(target: M2BrowserRuntime): { a: InstitutionBrowserProfile; b: InstitutionBrowserProfile } {
  const a = mockPortalAProfile(portalA);
  const b = mockPortalBProfile(portalB);
  target.registerMockInstitution(a);
  target.registerMockInstitution(b);
  return { a, b };
}

async function mockLogin(session: Awaited<ReturnType<M2BrowserRuntime['openSession']>>, accountId: string, password: string) {
  return session.mockOnlyLogin(accountId, password);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'm2b-'));
  portalA = new MockInstitution({ variant: 'portal-a' });
  portalB = new MockInstitution({ variant: 'portal-b' });
  blockedExternal = new BlockedTargetServer();
  blockedLiveLike = new BlockedTargetServer();
  await portalA.start();
  await portalB.start();
  await blockedExternal.start();
  await blockedLiveLike.start();
  portalA.baitTargetOrigin = blockedExternal.origin;
  portalA.redirectExternalTo = `${blockedExternal.origin}/phish`;
  runtime = new M2BrowserRuntime(dir, true, { allowMockPasswordEntry: true });
  registerBoth(runtime);
});

afterEach(async () => {
  await runtime.closeAll().catch(() => undefined);
  await portalA.stop();
  await portalB.stop();
  await blockedExternal.stop();
  await blockedLiveLike.stop();
  await rm(dir, { recursive: true, force: true });
});

describe('M2-2 브라우저 연동 기반', () => {
  it('사용자 직접 로그인 후 과정 검색과 나의 학습방을 읽기만 한다', async () => {
    const { a: profile } = registerBoth(runtime);
    const session = await runtime.openSession(profile, 'learner-a');
    expect(await session.checkLoginState()).toBe('logged_out');
    expect(session.identityLink()).toEqual({ userId: 'learner-a', institutionAccountId: 'learner-a', confirmed: false });
    expect(await mockLogin(session, 'learner-a', 'mock-portal-pass-a')).toBe('logged_in');
    expect(session.identityLink().confirmed).toBe(true);
    const search = await searchCoursesTool(session, '개인정보');
    expect(search.data.map((c) => c.externalCourseId)).toEqual(['P-201']);
    expect(JSON.stringify(search)).not.toContain('mock-portal-pass-a');
    expect(JSON.stringify(search.model)).not.toContain('가상학습자A');
    expect(JSON.stringify(search.model)).not.toContain('MOCK-1001');
    expect(JSON.stringify(search.model)).not.toContain('N0000001001');
    expect(JSON.stringify(search.model)).not.toContain('tok_learner-a_secret');
    expect(search.model).toEqual({
      institutionId: 'mock-portal-a',
      screen: 'search',
      loginState: 'logged_in',
      courses: [{ title: '개인정보 보호 연수', externalCourseId: 'P-201', educationYear: 2026, hours: 2 }],
    });
    const room = await lookupMyRoomTool(session);
    expect(room.data).toEqual([{ externalCourseId: 'P-201', title: '개인정보 보호 연수', progressPercent: null, completed: false, educationYear: 2026 }]);
    expect(room.model?.screen).toBe('my_room');
    expect(JSON.stringify(room.model)).not.toMatch(/가상학습자|010-0000|learner-a@example|tok_/);
    await expect(session.navigate('/courses/P-201/enroll')).rejects.toThrow();
  });

  it('실제 로그인 입력은 사용자가 직접 하고 자동 비밀번호 입력은 모의 시험에서만 허용한다', async () => {
    const locked = new M2BrowserRuntime(dir, true);
    const profile = mockPortalAProfile(portalA);
    locked.registerMockInstitution(profile);
    const session = await locked.openSession(profile, 'learner-a');
    await expect(session.mockOnlyLogin('learner-a', 'mock-portal-pass-a')).rejects.toThrow(/모의 시험/);
    await session.beginUserLogin();
    await session.userFill(profile.loginUserSelector, 'learner-a');
    await session.userFill(profile.loginPasswordSelector, 'mock-portal-pass-a');
    await session.userClick(profile.loginSubmitSelector);
    expect(await session.confirmUserLogin()).toBe('logged_in');
    expect(session.identityLink().confirmed).toBe(true);
    await locked.closeAll();
  });

  it('로그인 경로만 바뀌거나 화면 근거가 없으면 로그인 성공으로 보지 않는다', async () => {
    const profile = mockPortalAProfile(portalA);
    const session = await runtime.openSession(profile, 'learner-a');
    portalA.fakeLoginRedirect = true;
    await session.beginUserLogin();
    await session.userFill(profile.loginUserSelector, 'learner-a');
    await session.userFill(profile.loginPasswordSelector, 'mock-portal-pass-a');
    await session.userClick(profile.loginSubmitSelector);
    expect(await session.confirmUserLogin()).not.toBe('logged_in');
    expect(session.identityLink().confirmed).toBe(false);
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/로그인|만료/);
    portalA.fakeLoginRedirect = false;
    portalA.publicSearch = true;
    const other = await runtime.openSession(profile, 'learner-a2');
    await expect(other.searchCourses('')).rejects.toThrow(/로그인/);
    expect(other.view().loginState).not.toBe('logged_in');
  });

  it('앱 사용자와 기관 계정이 다르면 조회를 계속하지 않는다', async () => {
    const profile = mockPortalAProfile(portalA);
    const session = await runtime.openSession(profile, 'learner-a', 'learner-a2');
    await expect(mockLogin(session, 'learner-a', 'mock-portal-pass-a')).rejects.toThrow(/일치하지 않습니다/);
    expect(session.identityLink().confirmed).toBe(false);
    await expect(session.lookupMyRoom()).rejects.toThrow(/일치하지 않습니다/);
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/일치하지 않습니다/);
  });

  it('기관과 사용자마다 브라우저 세션과 로그인 상태를 분리한다', async () => {
    const { a, b } = registerBoth(runtime);
    const sessionA = await runtime.openSession(a, 'learner-a');
    const sessionA2 = await runtime.openSession(a, 'learner-a2');
    const sessionB = await runtime.openSession(b, 'learner-b');
    await mockLogin(sessionA, 'learner-a', 'mock-portal-pass-a');
    await mockLogin(sessionA2, 'learner-a2', 'mock-portal-pass-a2');
    await mockLogin(sessionB, 'learner-b', 'mock-portal-pass-b');
    const roomA = await lookupMyRoomTool(sessionA);
    const roomA2 = await lookupMyRoomTool(sessionA2);
    const roomB = await lookupMyRoomTool(sessionB);
    expect(roomA.data.map((r) => r.externalCourseId)).toEqual(['P-201']);
    expect(roomA2.data.map((r) => r.externalCourseId)).toEqual(['P-202']);
    expect(roomB.data.map((r) => r.externalCourseId)).toEqual(['Q-301']);
    expect(sessionA.view().url.startsWith(portalA.origin)).toBe(true);
    expect(sessionB.view().url.startsWith(portalB.origin)).toBe(true);
  });

  it('같은 기관·사용자 세션을 동시에 열면 하나만 만든다', async () => {
    const profile = mockPortalAProfile(portalA);
    const [first, second] = await Promise.all([runtime.openSession(profile, 'learner-a'), runtime.openSession(profile, 'learner-a')]);
    expect(first).toBe(second);
    expect(runtime.listSessions().filter((s) => s.institutionId === 'mock-portal-a' && s.userId === 'learner-a')).toHaveLength(1);
  });

  it('등록되지 않은 기관과 루프백이 아닌 주소로는 세션을 열지 않는다', async () => {
    const empty = new M2BrowserRuntime(dir, true);
    const profile = mockPortalAProfile(portalA);
    await expect(empty.openSession(profile, 'learner-a')).rejects.toThrow(/등록되지 않은/);
    expect(() => empty.registerMockInstitution({ ...profile, allowedOrigin: blockedLiveLike.origin.replace('127.0.0.1', '127.0.0.2') })).toThrow(/루프백|실제 기관/);
    empty.registerMockInstitution(profile);
    await expect(empty.openSession({ ...profile, allowedOrigin: blockedExternal.origin }, 'learner-a')).rejects.toThrow(/루프백|등록된 모의 기관/);
    await empty.closeAll();
  });

  it('다른 화면 문구의 두 번째 모의 기관도 같은 공통 도구로 조회한다', async () => {
    const session = await runtime.openSession(mockPortalBProfile(portalB), 'learner-b');
    await mockLogin(session, 'learner-b', 'mock-portal-pass-b');
    const search = await searchCoursesTool(session, '정보보안');
    expect(search.data[0]).toMatchObject({ externalCourseId: 'Q-301', title: '정보보안 공통과정', hours: 3 });
    const room = await lookupMyRoomTool(session);
    expect(room.data[0]?.progressPercent).toBe(20);
  });

  it('세션 만료를 감지하고 자동으로 조회를 이어가지 않는다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    portalA.expireAllSessions();
    expect(await session.checkLoginState()).toBe('expired');
    await expect(session.lookupMyRoom()).rejects.toThrow(/만료|로그인/);
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/만료|로그인/);
  });

  it('허용 목록 밖 요청, 리다이렉트, 팝업, 비허용 메서드를 차단한다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    expect(session.view().url.startsWith(portalA.origin)).toBe(true);
    await session.probeFetch(`${portalA.origin}/not-allowed`, 'GET');
    await session.probeFetch(`${portalA.origin}/search`, 'POST');
    await session.probeFetch(`${portalA.origin}/search`, 'PUT');
    await session.probeFetch(`${blockedExternal.origin}/x`, 'GET');
    await session.probeFetch(`${blockedLiveLike.origin}/`, 'GET');
    await expect(session.probeNavigate(`${blockedExternal.origin}/x`)).rejects.toThrow(/허용|차단/);
    await expect(session.probeNavigate(`${blockedLiveLike.origin}/`)).rejects.toThrow(/허용|차단/);
    await new Promise((r) => setTimeout(r, 200));
    const blocked = session.blockedRequests();
    expect(blocked.some((b) => b.url.includes('/not-allowed'))).toBe(true);
    expect(blocked.some((b) => b.url.includes(blockedExternal.origin) || b.reason.includes('오리진'))).toBe(true);
    expect(blocked.some((b) => b.url.includes(blockedLiveLike.origin) || b.reason.includes('오리진'))).toBe(true);
    expect(blocked.some((b) => b.reason.includes('메서드'))).toBe(true);
    expect(portalA.hitCount('/not-allowed')).toBe(0);
    expect(blockedExternal.requestCount, blockedExternal.requests.map((r) => `${r.method} ${r.url}`).join(', ')).toBe(0);
    expect(blockedLiveLike.requestCount, blockedLiveLike.requests.map((r) => `${r.method} ${r.url}`).join(', ')).toBe(0);

    portalA.bait = true;
    await session.searchCourses('');
    await new Promise((r) => setTimeout(r, 300));
    expect(session.blockedRequests().some((b) => b.url.includes(blockedExternal.origin) || b.reason.includes('팝업') || b.reason.includes('새 창'))).toBe(true);
    expect(blockedExternal.requestCount).toBe(0);

    portalA.bait = false;
    portalA.redirectExternal = true;
    await expect(session.navigate('/my-room')).rejects.toThrow(/허용|차단/);
    expect(blockedExternal.requestCount).toBe(0);
    portalA.redirectExternal = false;
    portalA.redirectDisallowed = true;
    await expect(session.searchCourses('')).rejects.toThrow(/허용|차단/);
    expect(portalA.hitCount('/not-allowed')).toBe(0);
    portalA.redirectDisallowed = false;
    portalA.redirectBlockedTo = `${blockedLiveLike.origin}/`;
    await expect(session.searchCourses('')).rejects.toThrow(/허용|차단/);
    expect(blockedLiveLike.requestCount).toBe(0);
    portalA.redirectBlockedTo = '';
  });

  it('제어권 인수·일시정지·계정 불일치 뒤에는 이전 모델 입력을 반환하지 않는다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    await session.searchCourses('개인정보');
    const before = await session.modelScreen();
    expect(before?.screen).toBe('search');
    session.takeOver();
    expect(await session.modelScreen()).toBeNull();
    session.releaseToAgent();
    await session.searchCourses('개인정보');
    expect((await session.modelScreen())?.screen).toBe('search');
    await session.pause();
    expect(await session.modelScreen()).toBeNull();
    session.resume();

    const mismatch = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a2', 'learner-a');
    await expect(mockLogin(mismatch, 'learner-a2', 'mock-portal-pass-a2')).rejects.toThrow(/일치하지 않습니다/);
    expect(await mismatch.modelScreen()).toBeNull();
  });

  it('화면 인식 실패를 정상 조회나 이수로 보지 않는다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    portalA.hideTables = true;
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/인식/);
    await expect(session.lookupMyRoom()).rejects.toThrow(/인식/);
    await expect(lookupMyRoomTool(session)).rejects.toThrow(/인식/);
  });

  it('제어권 인수·반환, 일시정지, 중지를 지원한다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    session.takeOver();
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/제어권/);
    session.releaseToAgent();
    await session.pause();
    await expect(session.lookupMyRoom()).rejects.toThrow(/일시정지/);
    session.resume();
    const room = await lookupMyRoomTool(session);
    expect(room.data.length).toBe(1);
    await session.stop();
    await expect(session.searchCourses('개인정보')).rejects.toThrow(/중지|실행/);
  });

  it('조회 중 제어권 인수·일시정지·중지 뒤에는 이전 화면 결과를 쓰지 않는다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await mockLogin(session, 'learner-a', 'mock-portal-pass-a');
    portalA.latencyMs = 700;

    const taking = session.searchCourses('개인정보');
    const takingFailed = expect(taking).rejects.toThrow(/제어|화면|결과|조작/);
    await new Promise((r) => setTimeout(r, 80));
    session.takeOver();
    await takingFailed;
    session.releaseToAgent();

    const pausing = session.lookupMyRoom();
    const pausingFailed = expect(pausing).rejects.toThrow(/일시정지|제어|화면|결과/);
    await new Promise((r) => setTimeout(r, 80));
    await session.pause();
    await pausingFailed;
    session.resume();

    portalA.latencyMs = 900;
    const stopping = session.searchCourses('개인정보');
    const stoppingFailed = expect(stopping).rejects.toThrow(/중지|실행|제어|화면|결과|닫|브라우저/);
    await new Promise((r) => setTimeout(r, 80));
    await session.stop();
    await stoppingFailed;
  });

  it('실제 모델 호출은 잠긴 게이트에서 거부한다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    expect(isM2LiveAllowed()).toBe(false);
    expect(runtime.liveAllowed()).toBe(false);
    await expect(session.requestLiveModel()).rejects.toThrow(/잠겨/);
    await expect(runtime.requestLiveModel()).rejects.toThrow(/잠겨/);
    await session.beginUserLogin();
    expect(await session.modelScreen()).toBeNull();
  });
});
