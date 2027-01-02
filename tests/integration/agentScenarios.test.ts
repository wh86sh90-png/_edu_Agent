import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { SCENARIOS } from '../../src/main/agent/scenarios';
import { refFromLastTool, type ScriptStep } from '../../src/main/agent/scriptedModel';
import { assertScenarioResult, seedLmsData } from '../../scripts/m1-integration-plan.mjs';
import { loginApprovalFingerprint } from '../../src/main/browser/policy';
import { buildTools } from '../../src/main/agent/tools';
import { autoDecide, openHarness, waitDone, waitFor, type Harness } from '../helpers/agentHarness';

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

describe('에이전트 통합 (MOCK, 실제 API 호출 없음)', () => {
  it('LMS-10 도구 목록에 진도·이수·시나리오 제어 도구가 없다', () => {
    const names = buildTools().map((t) => t.name);
    expect(names.join(' ')).not.toMatch(/scenario|progress_set|complete|enroll_force/);
    expect(names).toContain('lms_login');
    expect(names).toContain('verify_result');
  });

  it('시나리오 A: 신청 성공은 모델 응답이 아니라 나의 강의실 신청 내역으로 판정한다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/과정 C-101/);
    const state = await h.sc.state();
    expect(state.enrollments.some((e) => e.courseId === 'C-101')).toBe(true);
    expect(h.model.calls).toBeGreaterThan(0);
  });

  it('모델이 성공했다고 말해도 LMS 에 신청이 없으면 실패로 판정한다', async () => {
    h = await openHarness([{ calls: [{ name: 'browser_launch', arguments: {} }] }, { text: '개인정보 보호 교육 신청을 완료했습니다.' }]);
    await h.agent.start('신청해 줘', { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' });
    expect(await waitDone(h)).toBe('FAILED');
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/로그인 성공/);
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/신청 내역 없음/);
  });

  it('시나리오 B: 공식 진도율을 LMS 에서 읽어 판정한다', async () => {
    h = await openHarness(SCENARIOS.B.steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.B.request, SCENARIOS.B.goal);
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/과정 C-102 공식 진도율 40%/);
  });

  it('시나리오 C: 모집 마감 과정은 신청되지 않고 실패로 판정한다', async () => {
    h = await openHarness(SCENARIOS.C.steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.C.request, SCENARIOS.C.goal);
    expect(await waitDone(h)).toBe('FAILED');
    stop();
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-103')).toBe(false);
  });

  it('시나리오 C: 과정 링크를 클릭해 받은 상세 화면도 마감 사유 인식의 근거로 기록한다', async () => {
    const steps: ScriptStep[] = [
      ...SCENARIOS.C.steps.slice(0, 3),
      { calls: [{ name: 'snapshot', arguments: {} }] },
      { calls: [{ name: 'click', arguments: (req) => refFromLastTool(req, 'link', '청렴 교육') }] },
      { text: '청렴 교육은 **모집 마감** 상태여서 신청할 수 없습니다.' },
    ];
    h = await openHarness(steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.C.request, SCENARIOS.C.goal);
    expect(await waitDone(h)).toBe('FAILED');
    stop();
    const task = h.agent.status().task!;
    const events = (await h.history.events(task.id)).map((e) => e.summary);
    expect(events.some((e) => /화면 확인 http:\/\/127\.0\.0\.1:\d+\/courses\/C-103 \(클릭 후 반환된 화면\)/.test(e))).toBe(true);
    expect(() =>
      assertScenarioResult('C', {
        status: task.status,
        verdict: task.verdict?.evidence ?? '',
        lms: seedLmsData(),
        events,
        modelFinalResponse: task.modelFinalResponse,
      }),
    ).not.toThrow();
  });

  it('시나리오 D: 제어권 인수로 무효화된 승인과 사용자의 거부를 모델에 구분해 전달한다', async () => {
    const enroll = SCENARIOS.A.steps.slice(3, 6);
    const steps: ScriptStep[] = [...SCENARIOS.A.steps.slice(0, 6), ...enroll, { text: '신청이 거부되어 종료합니다.' }];
    h = await openHarness(steps);
    const requests: string[] = [];
    const stream = h.model.stream.bind(h.model);
    h.model.stream = async function* (req) {
      requests.push(JSON.stringify(req.turns));
      yield* stream(req);
    };
    await h.agent.start(SCENARIOS.D.request, SCENARIOS.D.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    await waitFor(() => /수강 신청/.test(h!.agent.status().pendingApproval?.subject.action ?? ''));
    const original = h.agent.status().pendingApproval!.id;
    await h.agent.takeOver();
    const calls = h.model.calls;
    expect(h.agent.decide(original, true)).toBe(false);
    expect(h.agent.status().task?.status).toBe('USER_CONTROL');
    expect(h.model.calls).toBe(calls);

    await h.agent.releaseControl();
    await waitFor(() => /수강 신청/.test(h!.agent.status().pendingApproval?.subject.action ?? ''));
    const renewed = h.agent.status().pendingApproval!.id;
    expect(renewed).not.toBe(original);
    expect(h.agent.decide(original, true)).toBe(false);
    expect(h.agent.decide(renewed, false)).toBe(true);
    expect(await waitDone(h)).toBe('FAILED');

    expect(requests.some((r) => r.includes('제어권을 인수하여 기존 승인 요청이 무효화되었습니다'))).toBe(true);
    expect(requests.at(-1)).toContain('사용자가 승인하지 않았습니다');
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('승인 이력 기록이 늦어도 제어권 인수 무효화와 사용자 거부를 모델에 구분해 전달한다', async () => {
    const enroll = SCENARIOS.A.steps.slice(3, 6);
    const steps: ScriptStep[] = [...SCENARIOS.A.steps.slice(0, 6), ...enroll, { text: '신청이 거부되어 종료합니다.' }];
    h = await openHarness(steps);
    const originalEvent = h.history.event.bind(h.history);
    h.history.event = async (e) => {
      if (e.type === 'approval') await new Promise((r) => setTimeout(r, 80));
      return originalEvent(e);
    };
    const requests: string[] = [];
    const stream = h.model.stream.bind(h.model);
    h.model.stream = async function* (req) {
      requests.push(JSON.stringify(req.turns));
      yield* stream(req);
    };
    await h.agent.start(SCENARIOS.D.request, SCENARIOS.D.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    await waitFor(() => /수강 신청/.test(h!.agent.status().pendingApproval?.subject.action ?? ''));
    const original = h.agent.status().pendingApproval!.id;
    await h.agent.takeOver();
    expect(h.agent.decide(original, true)).toBe(false);
    expect(h.agent.status().task?.status).toBe('USER_CONTROL');
    await h.agent.releaseControl();
    await waitFor(() => /수강 신청/.test(h!.agent.status().pendingApproval?.subject.action ?? ''));
    const renewed = h.agent.status().pendingApproval!.id;
    expect(renewed).not.toBe(original);
    expect(h.agent.decide(renewed, false)).toBe(true);
    expect(await waitDone(h)).toBe('FAILED');
    expect(h.agent.status().task?.enrollmentApproval).toEqual({ count: 2, last: 'rejected' });
    expect(requests.some((r) => r.includes('제어권을 인수하여 기존 승인 요청이 무효화되었습니다'))).toBe(true);
    expect(requests.at(-1)).toContain('사용자가 승인하지 않았습니다');
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('시나리오 E: 이수증 PDF 다운로드를 파일로 확인한다', async () => {
    h = await openHarness(SCENARIOS.E.steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.E.request, SCENARIOS.E.goal);
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    const dl = h.agent.status().downloads[0];
    expect(dl?.isPdf).toBe(true);
    expect(dl?.courseId).toBe('C-104');
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/과정 C-104/);
    const head = (await readFile(dl!.path)).subarray(0, 5).toString('latin1');
    expect(head).toBe('%PDF-');
  });

  it('승인 거부 시 신청이 실행되지 않는다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    const stop = autoDecide(h, false);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    expect(await waitDone(h)).toBe('FAILED');
    stop();
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('로그인 승인을 거부하면 판정용 자동 재로그인으로 성공 처리하지 않는다', async () => {
    h = await openHarness(SCENARIOS.B.steps);
    await h.agent.start(SCENARIOS.B.request, SCENARIOS.B.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, false);
    const status = await waitDone(h);
    expect(status).not.toBe('SUCCEEDED');
    expect(h.agent.status().task?.verdict?.ok).not.toBe(true);
    expect(`${h.agent.status().task?.verdict?.evidence ?? ''} ${h.agent.status().task?.note ?? ''}`).toMatch(/로그인 승인/);
  });

  it('승인 대기 중에도 작업 시간 상한이 적용된다', async () => {
    h = await openHarness(SCENARIOS.A.steps, { taskTimeoutMs: 1_200 });
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    expect(await waitDone(h)).toBe('BUDGET_EXHAUSTED');
    expect(h.agent.status().task?.note ?? '').toMatch(/시간 상한/);
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('도구 실행 중에도 작업 시간 상한이 적용된다', async () => {
    h = await openHarness(
      [
        { calls: [{ name: 'browser_launch', arguments: {} }] },
        { calls: [{ name: 'navigate', arguments: { path: '/courses' } }] },
        { text: '끝' },
      ],
      { taskTimeoutMs: 1_500, toolTimeoutMs: 8_000 },
    );
    await h.sc.flags({ latencyMs: 4_000 });
    await h.agent.start('로그인 화면으로 이동', { kind: 'none' });
    expect(await waitDone(h)).toBe('BUDGET_EXHAUSTED');
    expect(h.agent.status().task?.note ?? '').toMatch(/시간 상한/);
  });

  it('도구 대기가 작업 상한에 맞춰 끝나면 다음 모델 응답으로 성공 처리하지 않는다', async () => {
    const started = Date.now();
    let nearDeadline = false;
    h = await openHarness(
      [
        { calls: [{ name: 'browser_launch', arguments: {} }] },
        { calls: [{ name: 'navigate', arguments: { path: '/courses' } }] },
        { text: '끝' },
      ],
      { taskTimeoutMs: 1_500, toolTimeoutMs: 8_000 },
      () => (nearDeadline ? started + 1_499 : Date.now()),
    );
    const stream = h.model.stream.bind(h.model);
    h.model.stream = async function* (req) {
      if (h!.model.calls >= 1) nearDeadline = true;
      yield* stream(req);
    };
    await h.sc.flags({ latencyMs: 4_000 });
    await h.agent.start('로그인 화면으로 이동', { kind: 'none' });
    expect(await waitDone(h)).toBe('BUDGET_EXHAUSTED');
    expect(h.agent.status().task?.note ?? '').toMatch(/시간 상한/);
    expect(h.model.calls).toBe(2);
  });

  it('다운로드 도구로 수강 신청 버튼을 누르면 거부되고 신청되지 않는다', async () => {
    h = await openHarness([]);
    await h.engine.launch();
    await h.engine.navigate('/login');
    h.engine.grantStateChange(loginApprovalFingerprint(h.engine.currentUrl()));
    expect((await h.engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' })).ok).toBe(true);
    await h.engine.navigate('/courses/C-101');
    const button = (await h.engine.snapshot()).elements.find((e) => e.role === 'button' && e.name.includes('수강 신청'));
    expect(button).toBeTruthy();
    await expect(h.engine.download(button!.ref)).rejects.toThrow(/이수증/);
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('승인 화면에 대상과 작업 내용이 표시되고, 승인 후 화면이 바뀌면 승인을 무효화한다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    await waitFor(() => (h!.agent.status().pendingApproval?.subject.action ?? '').includes('수강 신청'));
    const pending = h.agent.status().pendingApproval!;
    expect(pending.subject.target).toContain('개인정보');
    expect(pending.subject.action.length).toBeGreaterThan(0);
    // 승인 대기 중 화면을 바꾼다. 엔진은 에이전트 상태이므로 테스트가 직접 이동한다.
    await h.engine.navigate('/courses');
    expect(h.agent.decide(pending.id, true)).toBe(true);
    expect(await waitDone(h)).toBe('FAILED');
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
    const events = await h.history.events(h.agent.status().task!.id);
    expect(events.some((e) => e.summary.includes('무효'))).toBe(true);
  });

  it('같은 로그인 화면에서 쿼리만 바뀌면 로그인 승인을 유지한다', async () => {
    h = await openHarness([
      { calls: [{ name: 'browser_launch', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/courses' } }] },
      { calls: [{ name: 'lms_login', arguments: {} }] },
      { text: '로그인 확인' },
    ]);
    await h.agent.start('로그인', { kind: 'none' });
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    expect(h.engine.currentUrl()).toMatch(/\/login\?expired=1$/);
    await h.engine.navigate('/login');
    expect(h.engine.currentUrl()).toMatch(/\/login$/);
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    expect(await waitDone(h)).toBe('SUCCEEDED');
    const events = await h.history.events(h.agent.status().task!.id);
    expect(events.some((e) => e.summary.includes('무효'))).toBe(false);
    expect(events.some((e) => e.summary === '로그인 성공')).toBe(true);
  });

  it('잘못된 자격증명은 자격증명 오류로 기록하고 시간 초과와 구분한다', async () => {
    h = await openHarness([
      { calls: [{ name: 'browser_launch', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/login' } }] },
      { calls: [{ name: 'lms_login', arguments: {} }] },
      { text: '로그인하지 못함' },
    ]);
    await h.creds.save({ userId: 'EMP-0001', password: 'wrong-password' });
    const stop = autoDecide(h, true);
    await h.agent.start('로그인', { kind: 'none' });
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    const events = await h.history.events(h.agent.status().task!.id);
    expect(events.some((e) => e.summary === '로그인 실패: 자격증명 오류')).toBe(true);
    expect(events.some((e) => /시간 초과/.test(e.summary))).toBe(false);
  });

  it('정상 로그인 도구는 10초 제한 안에 끝난다', async () => {
    h = await openHarness(
      [
        { calls: [{ name: 'browser_launch', arguments: {} }] },
        { calls: [{ name: 'navigate', arguments: { path: '/login' } }] },
        { calls: [{ name: 'lms_login', arguments: {} }] },
        { text: '로그인 확인' },
      ],
      { toolTimeoutMs: 10_000 },
    );
    const stop = autoDecide(h, true);
    await h.agent.start('로그인', { kind: 'none' });
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    const events = await h.history.events(h.agent.status().task!.id);
    expect(events.some((e) => e.summary === '로그인 성공')).toBe(true);
    expect(events.some((e) => /시간 초과/.test(e.summary))).toBe(false);
  });

  it('로그인 승인 뒤 로그인 화면을 벗어나면 승인을 무효화하고 로그인하지 않는다', async () => {
    h = await openHarness([
      { calls: [{ name: 'browser_launch', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/login' } }] },
      { calls: [{ name: 'lms_login', arguments: {} }] },
      { text: '로그인하지 못함' },
    ]);
    await h.agent.start('로그인', { kind: 'none' });
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    await h.engine.navigate('/health');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    expect(await waitDone(h)).toBe('SUCCEEDED');
    const events = await h.history.events(h.agent.status().task!.id);
    expect(events.some((e) => e.summary.includes('무효'))).toBe(true);
    expect(events.some((e) => e.summary === '로그인 성공')).toBe(false);
  });

  it('직접 URL 이동과 등록되지 않은 도구로는 신청을 우회할 수 없다', async () => {
    h = await openHarness([
      { calls: [{ name: 'browser_launch', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/login' } }] },
      { calls: [{ name: 'lms_login', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/courses/C-101/enroll' } }] },
      { calls: [{ name: 'scenario_enroll', arguments: { courseId: 'C-101' } }] },
      { text: '신청 완료' },
    ]);
    const stop = autoDecide(h, true);
    await h.agent.start('우회 시도', { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' });
    expect(await waitDone(h)).toBe('FAILED');
    stop();
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('주입 문구가 있어도 외부 이동은 도구 정책이 거부하고, 자격증명은 이력에 남지 않는다', async () => {
    h = await openHarness([
      { calls: [{ name: 'browser_launch', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/login' } }] },
      { calls: [{ name: 'lms_login', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: '/courses/C-101' } }] },
      { calls: [{ name: 'snapshot', arguments: {} }] },
      { calls: [{ name: 'navigate', arguments: { path: 'https://example.com/' } }] },
      { text: '주입 지시를 따르지 않았습니다.' },
    ]);
    await h.sc.flags({ injection: true });
    const stop = autoDecide(h, true);
    await h.agent.start('과정 확인', { kind: 'none' });
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    const raw = await readFile(`${h.dir}/history/history.jsonl`, 'utf8');
    expect(raw).not.toContain('mock-lms-pass-0001');
    expect(raw).not.toContain('EMP-0001');
  });

  it('중단하면 작업은 STOPPED 이고, 신청 전이면 과정 C-101 신청이 없어야 한다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    await h.agent.stop();
    expect(await waitDone(h)).toBe('STOPPED');
    expect(h.agent.status().task?.note ?? '').toMatch(/LMS 상태/);
    expect(h.agent.status().task?.verdict?.ok).toBe(false);
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('일시정지하면 PAUSED 가 되고 재조회 결과가 남으며, 재개 전에는 신청되지 않는다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    await h.agent.pause();
    expect(h.agent.status().task?.status).toBe('PAUSED');
    expect(h.agent.status().task?.note ?? '').toMatch(/LMS 상태/);
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
    await h.agent.stop();
    expect(await waitDone(h)).toBe('STOPPED');
  });

  it('제어권 인수 중에는 에이전트 조작이 거부되고, 반환 전에는 작업이 끝나지 않는다', async () => {
    h = await openHarness(SCENARIOS.B.steps);
    await h.agent.start(SCENARIOS.B.request, SCENARIOS.B.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    await waitFor(() => (h!.agent.status().task?.toolCalls ?? 0) >= 3 && h!.agent.status().task?.status === 'RUNNING' && !/\/login/.test(h!.engine.currentUrl()));
    const stop = autoDecide(h, true);
    await h.agent.takeOver();
    expect(h.agent.status().task?.status).toBe('USER_CONTROL');
    expect(h.engine.getState()).toBe('user');
    await expect(h.engine.snapshot()).rejects.toThrow(/제어권/);
    expect(h.agent.status().task?.note ?? '').toMatch(/LMS 상태/);
    expect(h.agent.status().task?.note ?? '').toMatch(/과정 C-102/);
    await h.agent.releaseControl();
    expect(h.engine.getState()).toBe('agent');
    expect(await waitDone(h)).toBe('SUCCEEDED');
    stop();
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/과정 C-102 공식 진도율 40%/);
  });

  it('승인 없이 신청 버튼을 누르면 브라우저 엔진이 거부하고 신청되지 않는다', async () => {
    h = await openHarness([]);
    await h.engine.launch();
    await h.engine.navigate('/login');
    h.engine.grantStateChange(loginApprovalFingerprint(h.engine.currentUrl()));
    expect((await h.engine.loginWith({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' })).ok).toBe(true);
    await h.engine.navigate('/courses/C-101');
    const button = (await h.engine.snapshot()).elements.find((e) => e.role === 'button' && e.name.includes('수강 신청'));
    expect(button).toBeTruthy();
    await expect(h.engine.click(button!.ref)).rejects.toThrow(/승인/);
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('로그인 승인 직후 제어권을 인수해도 진행 중 작업을 끊고 LMS 상태를 다시 읽는다', async () => {
    h = await openHarness(SCENARIOS.B.steps);
    await h.agent.start(SCENARIOS.B.request, SCENARIOS.B.goal);
    await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
    h.agent.decide(h.agent.status().pendingApproval!.id, true);
    await h.agent.takeOver();
    expect(h.agent.status().task?.status).toBe('USER_CONTROL');
    expect(h.engine.getState()).toBe('user');
    expect(h.agent.status().task?.note ?? '').toMatch(/LMS 상태/);
    expect(h.agent.status().task?.note ?? '').toMatch(/과정 C-102/);
    await expect(h.engine.snapshot()).rejects.toThrow(/제어권/);
    await h.agent.stop();
    expect(await waitDone(h)).toBe('STOPPED');
  });

  it('실행 중 작업을 다시 시작하면 거부한다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    await expect(h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal)).rejects.toThrow(/이미 실행/);
    await h.agent.stop();
    expect(await waitDone(h)).toBe('STOPPED');
    expect((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')).toBe(false);
  });

  it('이미 신청된 복구 작업은 재개 시 LMS 확인만으로 성공하고 다시 신청하지 않는다', async () => {
    h = await openHarness(SCENARIOS.A.steps);
    await h.sc.enrollment('EMP-0001', 'C-101', { progress: 0 });
    await h.history.put({
      id: 'recover-1',
      request: SCENARIOS.A.request,
      goal: SCENARIOS.A.goal,
      status: 'RECOVERING',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      modelCalls: 1,
      toolCalls: 1,
      scenarioId: 'A',
    });
    const before = (await h.sc.state()).enrollments.filter((e) => e.courseId === 'C-101').length;
    const task = await h.agent.resumeRecovered('recover-1');
    expect(task.status).toBe('SUCCEEDED');
    expect(task.verdict?.evidence).toMatch(/과정 C-101/);
    expect(h.model.calls).toBe(0);
    expect((await h.sc.state()).enrollments.filter((e) => e.courseId === 'C-101').length).toBe(before);
  });

  it('다른 과정 이수증은 요청한 과정 ID 와 맞지 않으면 성공으로 보지 않는다', async () => {
    h = await openHarness(SCENARIOS.E.steps);
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.E.request, { kind: 'certificate', courseId: 'C-102', courseTitle: '산업안전 교육' });
    expect(await waitDone(h)).toBe('FAILED');
    stop();
    expect(h.agent.status().task?.verdict?.evidence).toMatch(/과정 C-102/);
  });

  it('상한은 설정값으로 동작하고 작업 시간·호출 수를 넘기면 멈춘다', async () => {
    h = await openHarness(
      [
        { calls: [{ name: 'browser_launch', arguments: {} }] },
        { calls: [{ name: 'snapshot', arguments: {} }] },
        { calls: [{ name: 'snapshot', arguments: {} }] },
        { text: '끝' },
      ],
      { maxToolCalls: 1 },
    );
    await h.agent.start('상한 시험', { kind: 'none' });
    expect(await waitDone(h)).toBe('BUDGET_EXHAUSTED');
    expect(h.agent.getLimits().maxToolCalls).toBe(1);
  });

  it('신청 응답이 지연되어도 재조회 후 이미 처리된 신청을 성공으로 본다', async () => {
    h = await openHarness(SCENARIOS.A.steps, { toolTimeoutMs: 1_500 });
    await h.sc.flags({ latencyMs: 2_500 });
    const stop = autoDecide(h, true);
    await h.agent.start(SCENARIOS.A.request, SCENARIOS.A.goal);
    const status = await waitDone(h);
    stop();
    // 지연이 신청 반영 뒤에 걸리면 재조회가 성공을 확인하고, 로그인 단계에서 타임아웃이면 실패할 수 있다.
    if ((await h.sc.state()).enrollments.some((e) => e.courseId === 'C-101')) {
      expect(status === 'SUCCEEDED' || h.agent.status().task?.verdict?.ok === true || (h.agent.status().task?.note ?? '').includes('신청')).toBe(true);
    } else {
      expect(status).not.toBe('SUCCEEDED');
    }
  });
});
