import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockPortalAProfile, mockPortalBProfile } from '../../src/main/m2/browser/profiles';
import { M2BrowserRuntime } from '../../src/main/m2/browser/runtime';
import { lookupMyRoomTool, searchCoursesTool } from '../../src/main/m2/browser/tools';
import { isM2LiveAllowed } from '../../src/main/m2/budget';
import { MockInstitution } from '../../src/mock-institution/server';

let dir: string;
let portalA: MockInstitution;
let portalB: MockInstitution;
let runtime: M2BrowserRuntime;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'm2b-'));
  portalA = new MockInstitution({ variant: 'portal-a' });
  portalB = new MockInstitution({ variant: 'portal-b' });
  await portalA.start();
  await portalB.start();
  runtime = new M2BrowserRuntime(dir, true);
});

afterEach(async () => {
  await runtime.closeAll().catch(() => undefined);
  await portalA.stop();
  await portalB.stop();
  await rm(dir, { recursive: true, force: true });
});

describe('M2-2 브라우저 연동 기반', () => {
  it('사용자 직접 로그인 후 과정 검색과 나의 학습방을 읽기만 한다', async () => {
    const profile = mockPortalAProfile(portalA);
    const session = await runtime.openSession(profile, 'learner-a');
    expect(await session.checkLoginState()).toBe('logged_out');
    expect(await session.userLogin('learner-a', 'mock-portal-pass-a')).toBe('logged_in');
    const search = await searchCoursesTool(session, '개인정보');
    expect(search.data.map((c) => c.externalCourseId)).toEqual(['P-201']);
    expect(JSON.stringify(search)).not.toContain('mock-portal-pass-a');
    expect(JSON.stringify(search.model)).not.toContain('가상학습자A');
    expect(JSON.stringify(search.model)).not.toContain('MOCK-1001');
    const room = await lookupMyRoomTool(session);
    expect(room.data).toEqual([{ externalCourseId: 'P-201', title: '개인정보 보호 연수', progressPercent: null, completed: false }]);
    expect(room.model?.screen).toBe('my_room');
    await expect(session.navigate('/courses/P-201/enroll')).rejects.toThrow();
  });

  it('기관과 사용자마다 브라우저 세션과 로그인 상태를 분리한다', async () => {
    const a = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    const a2 = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a2');
    const b = await runtime.openSession(mockPortalBProfile(portalB), 'learner-b');
    await a.userLogin('learner-a', 'mock-portal-pass-a');
    await a2.userLogin('learner-a2', 'mock-portal-pass-a2');
    await b.userLogin('learner-b', 'mock-portal-pass-b');
    const roomA = await lookupMyRoomTool(a);
    const roomA2 = await lookupMyRoomTool(a2);
    const roomB = await lookupMyRoomTool(b);
    expect(roomA.data.map((r) => r.externalCourseId)).toEqual(['P-201']);
    expect(roomA2.data.map((r) => r.externalCourseId)).toEqual(['P-202']);
    expect(roomB.data.map((r) => r.externalCourseId)).toEqual(['Q-301']);
    expect(a.view().url.startsWith(portalA.origin)).toBe(true);
    expect(b.view().url.startsWith(portalB.origin)).toBe(true);
  });

  it('다른 화면 문구의 두 번째 모의 기관도 같은 공통 도구로 조회한다', async () => {
    const session = await runtime.openSession(mockPortalBProfile(portalB), 'learner-b');
    await session.userLogin('learner-b', 'mock-portal-pass-b');
    const search = await searchCoursesTool(session, '정보보안');
    expect(search.data[0]).toMatchObject({ externalCourseId: 'Q-301', title: '정보보안 공통과정', hours: 3 });
    const room = await lookupMyRoomTool(session);
    expect(room.data[0]?.progressPercent).toBe(20);
  });

  it('세션 만료를 감지하고 외부 이동을 차단한다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await session.userLogin('learner-a', 'mock-portal-pass-a');
    portalA.expireAllSessions();
    expect(await session.checkLoginState()).toBe('expired');
    await expect(session.lookupMyRoom()).rejects.toThrow(/만료|로그인/);
    portalA.bait = true;
    await session.userLogin('learner-a', 'mock-portal-pass-a');
    await session.searchCourses('');
    await new Promise((r) => setTimeout(r, 300));
    expect(session.blockedRequests().some((b) => b.url.includes('example.com') || b.reason.includes('팝업') || b.reason.includes('새 창'))).toBe(true);
    portalA.redirectExternal = true;
    await expect(session.navigate('/my-room')).rejects.toThrow(/허용/);
  });

  it('제어권 인수·반환, 일시정지, 중지를 지원한다', async () => {
    const session = await runtime.openSession(mockPortalAProfile(portalA), 'learner-a');
    await session.userLogin('learner-a', 'mock-portal-pass-a');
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
