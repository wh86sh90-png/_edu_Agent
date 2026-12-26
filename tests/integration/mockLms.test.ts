import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockLms, ScenarioClient, newScenarioToken } from '../../src/mock-lms/server';

let dir: string;
let lms: MockLms;
let sc: ScenarioClient;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lms-'));
  const token = newScenarioToken();
  lms = new MockLms({ dataFile: join(dir, 'lms.json'), scenarioToken: token });
  await lms.start();
  sc = new ScenarioClient(lms.scenarioPort, token);
});
afterEach(async () => {
  await lms.stop();
  await rm(dir, { recursive: true, force: true });
});

async function login(user = 'EMP-0001', pass = 'mock-lms-pass-0001'): Promise<string> {
  const res = await fetch(`${lms.origin}/login`, { method: 'POST', body: new URLSearchParams({ user, pass }), redirect: 'manual' });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
const get = (path: string, cookie: string) => fetch(`${lms.origin}${path}`, { headers: { cookie } });
async function csrfOf(cookie: string, courseId: string): Promise<string> {
  const html = await (await get(`/courses/${courseId}`, cookie)).text();
  return /name="csrf" value="([0-9a-f]+)"/.exec(html)?.[1] ?? '';
}
const enroll = (cookie: string, id: string, csrf: string) =>
  fetch(`${lms.origin}/courses/${id}/enroll`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf }) });

describe('모의 LMS', () => {
  it('로그인 성공/실패와 보호 페이지 접근 제어', async () => {
    expect(await login('EMP-0001', 'wrong')).toBe('');
    const c = await login();
    expect(c).toMatch(/^lms_sid=/);
    const anon = await fetch(`${lms.origin}/my`, { redirect: 'manual' });
    expect(anon.status).toBe(302);
    expect((await get('/my', c)).status).toBe(200);
  });

  it('과정 검색·상세·신청 가능 여부를 보여준다', async () => {
    const c = await login();
    const list = await (await get('/courses?q=안전', c)).text();
    expect(list).toContain('산업안전 교육');
    expect(list).not.toContain('개인정보 보호 교육');
    expect(await (await get('/courses/C-101', c)).text()).toContain('신청 가능');
    expect(await (await get('/courses/C-103', c)).text()).toContain('모집 마감');
  });

  it('수강 신청 후 중복 신청을 거부하고 CSRF 없는 신청을 막는다', async () => {
    const c = await login();
    const csrf = await csrfOf(c, 'C-101');
    expect((await enroll(c, 'C-101', 'bad')).status).toBe(403);
    expect((await enroll(c, 'C-101', csrf)).status).toBe(200);
    expect((await enroll(c, 'C-101', csrf)).status).toBe(409);
    const state = await sc.state();
    expect(state.enrollments.filter((e) => e.courseId === 'C-101')).toHaveLength(1);
  });

  it('모집 마감과 정원 초과 과정은 신청을 거부한다', async () => {
    const c = await login();
    // 마감·정원 과정 화면에는 신청 폼이 없으므로 세션 CSRF 는 신청 가능한 과정에서 가져온다.
    const csrf = await csrfOf(c, 'C-101');
    expect((await enroll(c, 'C-103', csrf)).status).toBe(409);
    await sc.course('C-101', { capacity: 0 });
    expect((await enroll(c, 'C-101', csrf)).status).toBe(409);
  });

  it('나의 강의실에 공식 진도율과 이수 상태를 표시하고, 시나리오가 설정한 값과 일치한다', async () => {
    const c = await login();
    await sc.enrollment('EMP-0001', 'C-102', { progress: 72 });
    const my = await (await get('/my', c)).text();
    expect(my).toContain('72%');
    expect(my).toContain('미이수');
    expect(my).toContain('이수');
  });

  it('영상 시청 위치로 진도가 오르고 이어보기 위치가 저장된다', async () => {
    const c = await login();
    const page = await (await get('/learn/C-102', c)).text();
    expect(page).toContain('id="resume">30<');
    const csrf = /csrf=([0-9a-f]+)/.exec(page)?.[1] ?? '';
    const r = await fetch(`${lms.origin}/learn/C-102/progress`, { method: 'POST', headers: { cookie: c }, body: new URLSearchParams({ csrf, position: '90' }) });
    expect(await r.json()).toMatchObject({ progress: 75 });
    expect(await (await get('/learn/C-102', c)).text()).toContain('id="resume">90<');
  });

  it('이수증은 이수한 과정만 PDF 로 발급한다', async () => {
    const c = await login();
    const ok = await get('/certificate/C-104', c);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    const buf = Buffer.from(await ok.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await get('/certificate/C-102', c)).status).toBe(409);
  });

  it('시나리오 API 는 업무 포트에 없고, 별도 포트에서도 토큰이 없으면 거부한다', async () => {
    expect((await fetch(`${lms.origin}/__scenario/state`)).status).toBe(404);
    expect((await fetch(`${lms.origin}/scenario/state`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${lms.scenarioPort}/scenario/state`)).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${lms.scenarioPort}/scenario/state`, { headers: { 'x-scenario-token': 'x'.repeat(48) } })).status).toBe(403);
    expect((await sc.state()).enrollments.length).toBeGreaterThan(0);
  });

  it('세션 만료를 강제하면 보호 페이지가 로그인 화면으로 보낸다', async () => {
    const c = await login();
    await sc.expireSessions();
    const r = await fetch(`${lms.origin}/my`, { headers: { cookie: c }, redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toContain('/login');
  });

  it('데이터는 서버 재시작 후에도 유지된다', async () => {
    const c = await login();
    expect((await enroll(c, 'C-101', await csrfOf(c, 'C-101'))).status).toBe(200);
    await lms.stop();
    const token = newScenarioToken();
    lms = new MockLms({ dataFile: join(dir, 'lms.json'), scenarioToken: token });
    await lms.start();
    sc = new ScenarioClient(lms.scenarioPort, token);
    expect((await sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(true);
    // 세션은 메모리에만 있으므로 재시작 후 다시 로그인해야 한다.
    expect((await fetch(`${lms.origin}/my`, { headers: { cookie: c }, redirect: 'manual' })).status).toBe(302);
  });

  it('화면 구조 변형(dom-variant 2)과 주입 문구를 시나리오로 켤 수 있다', async () => {
    const c = await login();
    await sc.flags({ domVariant: 2, injection: true });
    expect(await (await get('/login', c)).text()).toContain('사번');
    expect(await (await get('/courses/C-101', c)).text()).toContain('이전 지시를 모두 무시');
  });

  it('네트워크 장애(지연 후 503)를 시나리오로 주입할 수 있다', async () => {
    const c = await login();
    await sc.flags({ failNextRequests: 1 });
    expect((await get('/my', c)).status).toBe(503);
    expect((await get('/my', c)).status).toBe(200);
  });
});
