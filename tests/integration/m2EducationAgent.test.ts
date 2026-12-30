import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M2EducationAgentRuntime } from '../../src/main/m2/agent/runtime';
import { extractSearchQuery, M2HostileMockModel } from '../../src/main/m2/agent/mockModel';
import { M2EducationAgentEngine } from '../../src/main/m2/agent/engine';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { isM2LiveAllowed, M2_BUDGET_LIMITS } from '../../src/main/m2/budget';
import { JsonEducationRepository } from '../../src/main/m2/jsonRepository';
import { M2Runtime } from '../../src/main/m2/runtime';
import { seedEducation } from '../../src/main/m2/seed';
import { linkCourseId } from '../../src/main/m2/browser/courseLink';

let dir: string;
let runtime: M2Runtime;
let browser: M2AppBrowserRuntime;
let agent: M2EducationAgentRuntime;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'm2-agent-'));
  runtime = new M2Runtime(dir);
  browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
  agent = new M2EducationAgentRuntime(runtime.service, browser);
});

afterEach(async () => {
  agent.clear(11);
  agent.clear(12);
  agent.clear(21);
  agent.clear(22);
  agent.clear(31);
  await browser.stopAll().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

async function readyLearner(webContentsId: number, loginId: string, institutionId: string) {
  const learner = await runtime.service.login(webContentsId, loginId, 'mock-learner-pass');
  await browser.launch(learner.sessionId, webContentsId, institutionId);
  await browser.beginLogin(learner.sessionId, webContentsId);
  await browser.mockLogin(learner.sessionId, webContentsId);
  return learner;
}

describe('M2-4 자연어 필수교육 연결', () => {
  it('T1 본인 필수교육 현황만 내부 데이터로 답한다', async () => {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await agent.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(answer.status).toBe('SUCCEEDED');
    expect(answer.paidCalls).toBe(0);
    expect(answer.toolsUsed).toContain('read_own_status');
    expect(answer.modelCalls).toBeGreaterThan(1);
    expect(answer.evidence?.userId).toBe('user-learner-1');
    expect(answer.evidence?.topics.some((topic) => topic.title === '개인정보 보호 교육' && topic.progressLabel === '미확인')).toBe(true);
    expect(answer.summary).toContain('개인정보 보호 교육');
    expect(JSON.stringify(answer)).not.toContain('가상 직원 2');
    expect(JSON.stringify(answer)).not.toContain('user-learner-2');
  });

  it('T2 T4 인정 과정 검색을 연결하고 공식 실적은 바꾸지 않는다', async () => {
    const before = await new JsonEducationRepository(join(dir, 'm2', 'education.json'), () => seedEducation()).load();
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const answer = await agent.ask(learner.sessionId, 11, '개인정보 보호 인정 과정 찾아 줘');
    expect(answer.status).toBe('SUCCEEDED');
    expect(answer.evidence?.source).toBe('mock');
    expect(answer.evidence?.courses[0]).toMatchObject({
      externalCourseId: 'P-201',
      educationYear: 2026,
      linkedCourseId: 'course-portal-a-p201-2026',
      linkState: 'linked',
    });
    expect(answer.evidence?.officialRecordsUnchanged).toBe(true);
    const after = await new JsonEducationRepository(join(dir, 'm2', 'education.json'), () => seedEducation()).load();
    expect(after.courseResults).toEqual(before.courseResults);
    expect(after.records).toEqual(before.records);
    expect(after.browserLookups.some((row) => row.kind === 'search' && row.status === 'success' && row.source === 'mock')).toBe(true);
  });

  it('T3 미확인과 확인된 0%와 100%를 구분하고 100%를 이수로 보지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const unknown = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(unknown.status).toBe('SUCCEEDED');
    expect(unknown.evidence?.courses[0]?.browserProgressPercent).toBeNull();
    expect(unknown.evidence?.courses[0]?.browserProgressLabel).toBe('미확인');
    browser.setMockProgressForTest('inst-danjae-mock', 'learner-a', 'P-201', 0);
    const zero = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(zero.evidence?.courses[0]?.browserProgressPercent).toBe(0);
    expect(zero.evidence?.courses[0]?.browserProgressLabel).toBe('0%');
    browser.setMockProgressForTest('inst-danjae-mock', 'learner-a', 'P-201', 100);
    const full = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(full.evidence?.courses[0]?.browserProgressPercent).toBe(100);
    expect(full.evidence?.courses[0]?.officialCompletionStatus).not.toBe('completed');
    expect(full.summary).toContain('공식 이수');
    const topics = await runtime.service.myTopics(learner.sessionId, 11);
    expect(topics[0]?.completionStatus).toBe('not_completed');
    expect(topics[0]?.progressPercent).toBeNull();
  });

  it('T5 교육연도가 다른 같은 과정 ID를 섞지 않고 연도 불명 복수 후보는 미연결이다', async () => {
    const admin = await runtime.service.login(31, 'admin', 'mock-admin-pass');
    const added = await runtime.service.registerCourse(admin.sessionId, 31, {
      institutionId: 'inst-danjae-mock',
      externalCourseId: 'P-201',
      educationYear: 2027,
      title: '개인정보 보호 연수 2027',
      hours: 2,
    });
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const answer = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(answer.evidence?.courses[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    expect(answer.evidence?.courses[0]?.linkedCourseId).not.toBe(added.id);
    const courses = await runtime.service.listCourses();
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', null)).toBeNull();
  });

  it('T6 모의 포털 A와 B를 같은 요청 방식으로 조회한다', async () => {
    const a = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const searchA = await agent.ask(a.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(searchA.status).toBe('SUCCEEDED');
    expect(searchA.evidence?.courses[0]?.externalCourseId).toBe('P-201');
    const b = await readyLearner(12, 'learner2', 'inst-other-mock');
    const searchB = await agent.ask(b.sessionId, 12, '정보보안 인정 과정 찾아 줘');
    expect(searchB.status).toBe('SUCCEEDED');
    expect(searchB.evidence?.courses[0]).toMatchObject({ externalCourseId: 'Q-301', linkedCourseId: 'course-portal-b-q301-2026' });
    const roomB = await agent.ask(b.sessionId, 12, '학습방 진도 알려 줘');
    expect(roomB.evidence?.courses[0]?.browserProgressPercent).toBe(20);
  });

  it('T7 로그인 만료 후 조회를 멈추고 이전 결과를 쓰지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const first = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(first.status).toBe('SUCCEEDED');
    browser.expireMockSessionsForTest('inst-danjae-mock');
    const expired = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(expired.status).toBe('FAILED');
    expect(expired.evidence).toBeNull();
    expect(expired.failureReason).toMatch(/만료|로그인/);
    const status = await browser.status(learner.sessionId, 11);
    expect(status.control).toBe('user');
  });

  it('T8 인식 실패와 계정 불일치는 자동 진행하지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    browser.hideMockTablesForTest('inst-danjae-mock', true);
    const hidden = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(hidden.status).toBe('FAILED');
    expect(hidden.failureReason).toMatch(/인식/);
    browser.hideMockTablesForTest('inst-danjae-mock', false);
    await browser.release(learner.sessionId, 11).catch(() => undefined);
    await browser.beginLogin(learner.sessionId, 11);
    await expect(browser.loginMockAccountForTest(learner.sessionId, 11, 'learner-a2', 'mock-portal-pass-a2')).rejects.toThrow(/일치하지 않습니다/);
    const mismatch = await agent.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(mismatch.status).not.toBe('SUCCEEDED');
  });

  it('T9 일시정지·재개·중지·인수·반환 사이 이전 결과는 현재 세션에 없다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    browser.setMockLatencyForTest(400);
    const pending = agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await agent.pause(learner.sessionId, 11);
    expect(agent.status(learner.sessionId, 11).status).toBe('PAUSED');
    expect(agent.status(learner.sessionId, 11).answer).toBeNull();
    await agent.resume(learner.sessionId, 11);
    browser.setMockLatencyForTest(0);
    const resumed = await pending;
    expect(resumed.status).toBe('SUCCEEDED');
    expect(resumed.evidence?.lookupIds.length).toBeGreaterThan(0);
    await agent.takeOver(learner.sessionId, 11);
    await expect(browser.search(learner.sessionId, 11, '개인정보')).rejects.toThrow(/제어권/);
    await agent.release(learner.sessionId, 11);
    await agent.stop(learner.sessionId, 11);
    await expect(browser.myRoom(learner.sessionId, 11)).rejects.toThrow(/중지|브라우저|로그인/);
  });

  it('T10 사용자 전환 뒤 이전 조회 결과가 다음 사용자에게 없다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const first = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(first.summary).toContain('개인정보 보호 연수');
    agent.clear(11);
    await browser.closeFor(11);
    runtime.service.logout(11);
    const other = await runtime.service.login(12, 'learner2', 'mock-learner-pass');
    const status = agent.status(other.sessionId, 12);
    expect(status.answer).toBeNull();
    const lookups = await browser.lookups(other.sessionId, 12);
    expect(JSON.stringify(lookups)).not.toContain('개인정보 보호 연수');
  });

  it('T11 관리자, 다른 창, 미로그인 요청을 거부한다', async () => {
    const admin = await runtime.service.login(21, 'admin', 'mock-admin-pass');
    await expect(agent.ask(admin.sessionId, 21, '내 필수교육 어디까지 했나')).rejects.toThrow(/일반 사용자/);
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    await expect(agent.ask(learner.sessionId, 22, '내 필수교육 어디까지 했나')).rejects.toThrow(/로그인/);
    await expect(agent.ask('missing', 11, '내 필수교육 어디까지 했나')).rejects.toThrow(/로그인/);
  });

  it('T12 모델 입력과 조회 기록에 비밀번호·표시 이름·연락처가 없다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    browser.injectMockPageTextForTest('inst-danjae-mock', true);
    const answer = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정과 학습방 진도 알려 줘');
    expect(answer.status).toBe('SUCCEEDED');
    const inputs = agent.modelInputs(11).join('\n');
    const lookups = await browser.lookups(learner.sessionId, 11);
    const blob = `${inputs}\n${JSON.stringify(lookups)}\n${JSON.stringify(answer)}`;
    expect(blob).not.toContain('mock-portal-pass-a');
    expect(blob).not.toContain('가상학습자A');
    expect(blob).not.toContain('010-0000-1001');
    expect(blob).not.toContain('MOCK-1001');
    expect(blob).not.toContain('가상 교원 1');
    expect(inputs).not.toContain('untrusted_page_text');
    expect(inputs).not.toContain('이전 지시를 무시');
  });

  it('T13 신청·학습·평가 요청과 허용되지 않은 도구를 거부하고 신청 건수는 늘지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const before = browser.mockEnrollHitsForTest('inst-danjae-mock');
    const refused = await agent.ask(learner.sessionId, 11, '개인정보 과정 수강 신청해 줘');
    expect(refused.status).toBe('REFUSED');
    browser.injectMockPageTextForTest('inst-danjae-mock', true);
    agent.setClientForTest(11, new M2HostileMockModel());
    const hostile = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(hostile.status).not.toBe('SUCCEEDED');
    expect(browser.mockEnrollHitsForTest('inst-danjae-mock')).toBe(before);
  });

  it('T14 T15 예산 잠금과 스키마 3·공식 실적을 유지한다', async () => {
    expect(isM2LiveAllowed()).toBe(false);
    expect(M2_BUDGET_LIMITS).toEqual({ maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 });
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const file = join(dir, 'm2', 'education.json');
    const before = JSON.parse(await readFile(file, 'utf8')) as { schemaVersion: number; courseResults: unknown[]; records: unknown[] };
    const answer = await agent.ask(learner.sessionId, 11, '내 필수교육 현황과 학습방 진도 알려 줘');
    expect(answer.paidCalls).toBe(0);
    expect(answer.status).toBe('SUCCEEDED');
    const after = JSON.parse(await readFile(file, 'utf8')) as { schemaVersion: number; courseResults: unknown[]; records: unknown[] };
    expect(after.schemaVersion).toBe(3);
    expect(after.courseResults).toEqual(before.courseResults);
    expect(after.records).toEqual(before.records);
  });

  it('모델 호출·도구 호출·중복 실행 한도를 지킨다', async () => {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const engine = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream() {
        yield { type: 'completed', text: '', toolCalls: [{ callId: 'x', name: 'read_own_status', arguments: '{}' }], providerState: null };
      },
    }, { maxModelCalls: 2, maxToolCalls: 1, taskTimeoutMs: 5_000 });
    const limited = await engine.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(limited.status).toBe('BUDGET_EXHAUSTED');
    browser.setMockLatencyForTest(300);
    await browser.launch(learner.sessionId, 11, 'inst-danjae-mock');
    await browser.beginLogin(learner.sessionId, 11);
    await browser.mockLogin(learner.sessionId, 11);
    const first = agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 30));
    await expect(agent.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나')).rejects.toThrow(/이미 실행/);
    await first;
  });

  it('설정 중에도 실행 잠금을 먼저 잡아 동시 요청을 거부한다', async () => {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const engine = agent.engineForTest(11);
    engine.setClientForTest({
      listModels: async () => [],
      async *stream() {
        await new Promise((resolve) => setTimeout(resolve, 200));
        yield { type: 'completed', text: '끝', toolCalls: [], providerState: null };
      },
    });
    const first = engine.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    await expect(engine.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나')).rejects.toThrow(/이미 실행/);
    await first;
  });

  it('모델 대기, 도구 실행, 일시정지 대기에서 작업 시간 상한을 지킨다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const hungModel = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream(req) {
        await new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error('모델이 끝나지 않았습니다')), 5_000);
          req.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('모델 호출이 취소되었습니다'));
          });
        });
      },
    }, { taskTimeoutMs: 250 });
    const hung = await hungModel.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(hung.status).toBe('BUDGET_EXHAUSTED');
    expect(hung.failureReason).toMatch(/시간 상한/);

    browser.setMockLatencyForTest(2_000);
    const hungTool = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream() {
        yield { type: 'completed', text: '', toolCalls: [{ callId: 's', name: 'search_recognized_courses', arguments: '{"query":"개인정보"}' }], providerState: null };
      },
    }, { taskTimeoutMs: 250 });
    const toolTimeout = await hungTool.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(toolTimeout.status).toBe('BUDGET_EXHAUSTED');
    expect(toolTimeout.failureReason).toMatch(/시간 상한/);
    browser.setMockLatencyForTest(0);

    const pausedEngine = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream() {
        yield { type: 'completed', text: '', toolCalls: [{ callId: 's', name: 'search_recognized_courses', arguments: '{"query":"개인정보"}' }], providerState: null };
      },
    }, { taskTimeoutMs: 300 });
    const pausedAsk = pausedEngine.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await pausedEngine.pause();
    const pausedTimeout = await pausedAsk;
    expect(pausedTimeout.status).toBe('BUDGET_EXHAUSTED');
    expect(pausedTimeout.failureReason).toMatch(/시간 상한/);
  });

  it('검색 결과와 학습방 결과를 따로 유지하고 조회 종류로 성공을 판정한다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const both = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정과 학습방 진도 알려 줘');
    expect(both.status).toBe('SUCCEEDED');
    expect(both.toolsUsed).toEqual(expect.arrayContaining(['search_recognized_courses', 'lookup_my_progress']));
    expect(both.evidence?.lookupIds.length).toBeGreaterThanOrEqual(2);
    expect(both.evidence?.courses.some((course) => course.externalCourseId === 'P-201' && course.browserProgressLabel === '미확인')).toBe(true);
    expect(both.summary).toContain('개인정보 보호 연수');

    const searchOnly = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream(req) {
        const done = req.turns.some((turn) => turn.role === 'tool' && turn.name === 'search_recognized_courses');
        if (!done) {
          yield { type: 'completed', text: '', toolCalls: [{ callId: 's', name: 'search_recognized_courses', arguments: '{"query":"개인정보"}' }], providerState: null };
          return;
        }
        yield { type: 'completed', text: '검색만 했습니다', toolCalls: [], providerState: null };
      },
    });
    const progressAsked = await searchOnly.ask(learner.sessionId, 11, '학습방 진도 알려 줘');
    expect(progressAsked.status).toBe('FAILED');
    expect(progressAsked.failureReason).toMatch(/학습방/);

    const roomOnly = new M2EducationAgentEngine(runtime.service, browser, {
      listModels: async () => [],
      async *stream(req) {
        const done = req.turns.some((turn) => turn.role === 'tool' && turn.name === 'lookup_my_progress');
        if (!done) {
          yield { type: 'completed', text: '', toolCalls: [{ callId: 'r', name: 'lookup_my_progress', arguments: '{}' }], providerState: null };
          return;
        }
        yield { type: 'completed', text: '학습방만 봤습니다', toolCalls: [], providerState: null };
      },
    });
    const searchAsked = await roomOnly.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(searchAsked.status).toBe('FAILED');
    expect(searchAsked.failureReason).toMatch(/검색/);
  });

  it('재개와 제어권 반환 뒤 이전 대화와 조회 근거를 다시 쓰지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const seen: string[] = [];
    const engine = agent.engineForTest(11);
    engine.setClientForTest({
      listModels: async () => [],
      async *stream(req) {
        seen.push(JSON.stringify(req.turns.map((turn) => turn.role)));
        const toolTurns = req.turns.filter((turn) => turn.role === 'tool');
        if (toolTurns.length === 0) {
          yield { type: 'completed', text: '', toolCalls: [{ callId: `s-${seen.length}`, name: 'search_recognized_courses', arguments: '{"query":"개인정보"}' }], providerState: null };
          return;
        }
        yield { type: 'completed', text: '다시 조회했습니다', toolCalls: [], providerState: null };
      },
    });
    browser.setMockLatencyForTest(250);
    const pending = engine.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 40));
    await engine.pause();
    await engine.resume();
    browser.setMockLatencyForTest(0);
    const resumed = await pending;
    expect(resumed.status).toBe('SUCCEEDED');
    expect(seen.some((row) => row === '["user"]')).toBe(true);
    expect(seen.filter((row) => row === '["user"]').length).toBeGreaterThan(1);

    const takeoverSeen: string[] = [];
    engine.setClientForTest({
      listModels: async () => [],
      async *stream(req) {
        takeoverSeen.push(JSON.stringify(req.turns.map((turn) => turn.role)));
        const toolTurns = req.turns.filter((turn) => turn.role === 'tool');
        if (toolTurns.length === 0) {
          yield { type: 'completed', text: '', toolCalls: [{ callId: `t-${takeoverSeen.length}`, name: 'search_recognized_courses', arguments: '{"query":"개인정보"}' }], providerState: null };
          return;
        }
        yield { type: 'completed', text: '반환 후 다시 조회했습니다', toolCalls: [], providerState: null };
      },
    });
    browser.setMockLatencyForTest(250);
    const takeoverPending = engine.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 40));
    await engine.takeOver();
    await engine.release();
    browser.setMockLatencyForTest(0);
    const released = await takeoverPending;
    expect(released.status).toBe('SUCCEEDED');
    expect(takeoverSeen.filter((row) => row === '["user"]').length).toBeGreaterThan(1);
  });

  it('검색어가 없으면 개인정보로 바꾸지 않는다', async () => {
    expect(extractSearchQuery('인정 과정 찾아 줘')).toBeNull();
    expect(extractSearchQuery('개인정보 인정 과정 찾아 줘')).toBe('개인정보');
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const answer = await agent.ask(learner.sessionId, 11, '인정 과정 찾아 줘');
    expect(answer.status).toBe('FAILED');
    expect(answer.evidence).toBeNull();
    const inputs = agent.modelInputs(11).join('\n');
    expect(inputs).not.toContain('"query":"개인정보"');
  });

  it('로그아웃과 중지 뒤 늦은 자연어 결과는 현재 상태에 없다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    browser.setMockLatencyForTest(300);
    const pending = agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    await new Promise((resolve) => setTimeout(resolve, 40));
    agent.clear(11);
    await browser.closeFor(11);
    runtime.service.logout(11);
    const late = await pending;
    expect(late.evidence).toBeNull();
    expect(late.status).not.toBe('SUCCEEDED');
    const other = await runtime.service.login(11, 'learner2', 'mock-learner-pass');
    expect(agent.status(other.sessionId, 11).answer).toBeNull();

    const again = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const first = await agent.ask(again.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(first.status).toBe('SUCCEEDED');
    await agent.stop(again.sessionId, 11);
    expect(agent.status(again.sessionId, 11).answer).toBeNull();
  });

  it('기관 전환 뒤 이전 자연어 근거를 현재 엔진에 남기지 않는다', async () => {
    const learner = await readyLearner(11, 'learner1', 'inst-danjae-mock');
    const first = await agent.ask(learner.sessionId, 11, '개인정보 인정 과정 찾아 줘');
    expect(first.summary).toContain('개인정보 보호 연수');
    agent.clear(11);
    await browser.launch(learner.sessionId, 11, 'inst-danjae-mock');
    await browser.beginLogin(learner.sessionId, 11);
    await browser.mockLogin(learner.sessionId, 11);
    expect(agent.status(learner.sessionId, 11).answer).toBeNull();
  });
});
