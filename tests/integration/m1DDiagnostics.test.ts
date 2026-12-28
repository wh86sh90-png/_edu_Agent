import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { SCENARIOS } from '../../src/main/agent/scenarios';
import type { ScriptStep } from '../../src/main/agent/scriptedModel';
import { compactTurnsForModel } from '../../src/main/agent/context';
import {
  assertScenarioResult,
  dFailureClassification,
  dVerificationSteps,
  SCENARIO_PLAN,
  scenarioDetails,
  seedLmsData,
} from '../../scripts/m1-integration-plan.mjs';
import { openHarness, waitDone, waitFor, type Harness } from '../helpers/agentHarness';

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const request = SCENARIO_PLAN.D!.request;
const beforeApproval: ScriptStep[] = [
  ...SCENARIOS.D.steps.slice(0, 5),
  { calls: [{ name: 'query', arguments: { role: 'button', name: '수강 신청' } }] },
];

async function login() {
  await h!.agent.start(request, SCENARIOS.D.goal);
  await waitFor(() => h!.agent.status().pendingApproval?.subject.action === '로그인');
  h!.agent.decide(h!.agent.status().pendingApproval!.id, true);
}

async function waitEnrollment() {
  await waitFor(() => /수강 신청/.test(h!.agent.status().pendingApproval?.subject.action ?? ''));
  return h!.agent.status().pendingApproval!;
}

async function collect() {
  await waitFor(() => !h!.agent.isRunning());
  await h!.history.flush();
  const task = h!.agent.status().task!;
  const events = await h!.history.events(task.id);
  return scenarioDetails('D', { id: 'D' }, { task, events }, seedLmsData());
}

describe('D 조기 종료 진단과 승인 요청', () => {
  it('승인 요청 없이 종료하면 최종 응답과 종료 원인을 저장하고 제어권 검증을 미실행으로 기록한다', async () => {
    const final = 'C-101 화면을 확인했습니다. 수강 신청을 진행할까요? mock-lms-pass-0001 sk-abcdefghijklmnopqrstuvwxyz';
    h = await openHarness([...beforeApproval, { text: final }]);
    const requests: Array<{ turns: unknown; tools: unknown }> = [];
    const stream = h.model.stream.bind(h.model);
    h.model.stream = async function* (req) {
      requests.push(JSON.parse(JSON.stringify({ turns: req.turns, tools: req.tools })));
      yield* stream(req);
    };
    const initial = await readFile(`${h.dir}/lms.json`, 'utf8');
    await login();
    expect(await waitDone(h)).toBe('FAILED');
    const details = await collect();
    const task = h.agent.status().task!;
    expect(task.modelFinalResponse).toContain('수강 신청을 진행할까요?');
    expect(task.modelFinalResponse).toContain('[REDACTED]');
    expect(task.termination?.code).toBe('MODEL_ENDED_BEFORE_ENROLLMENT_APPROVAL');
    expect(task.termination?.reason).toContain('수강 신청 버튼의 참조 ID가 전달된 기록');
    expect(task.enrollmentApproval).toBeUndefined();
    expect(task.enrollmentObservations?.map((o) => o.tool)).toEqual(['snapshot', 'query']);
    expect(task.enrollmentObservations?.every((o) => o.buttonRefs.length === 1)).toBe(true);

    const first = JSON.stringify(requests[0]);
    expect(first).toContain('click 도구를 호출하면 앱이 먼저 사용자 승인 요청을 만들고');
    const tools = requests[0]!.tools as Array<{ name: string; description: string; parameters: { required?: string[] } }>;
    const click = tools.find((t) => t.name === 'click')!;
    expect(click.description).toContain('수강 신청 승인 요청도 수강 신청 버튼에 이 도구를 호출');
    expect(click.parameters.required).toEqual(['ref']);
    const lastTurns = requests.at(-1)!.turns as Array<{ role: string; output?: string }>;
    const observed = lastTurns.filter((t) => t.role === 'tool').map((t) => JSON.parse(t.output ?? '{}') as { url?: string; elements?: string });
    const snapshotTurns = requests[beforeApproval.length - 1]!.turns as Array<{ role: string; output?: string }>;
    const snapshot = snapshotTurns.filter((t) => t.role === 'tool').map((t) => JSON.parse(t.output ?? '{}') as { url?: string; elements?: string }).at(-1);
    expect(snapshot?.url).toMatch(/\/courses\/C-101$/);
    expect(snapshot?.elements).toMatch(/\[e\d+\] button "수강 신청"/);
    expect(observed.at(-1)?.elements).toMatch(/\[e\d+\] button "수강 신청"/);

    const events = (details.events as string[]) ?? [];
    expect(() =>
      assertScenarioResult('D', {
        status: task.status,
        verdict: task.verdict?.evidence ?? '',
        lms: seedLmsData(),
        events,
        termination: task.termination,
      }),
    ).toThrow(/시험 선행조건 미충족/);
    const steps = dVerificationSteps(details, '조기 종료');
    expect(steps.find((s) => s.id === 'login')?.status).toBe('PASS');
    expect(steps.find((s) => s.id === 'initialApproval')?.status).toBe('FAIL');
    for (const id of ['takeover', 'paused', 'release', 'newApproval', 'staleAfterRelease', 'rejection']) {
      expect(steps.find((s) => s.id === id)?.status).toBe('NOT_RUN');
    }
    expect(dFailureClassification(details, '조기 종료').code).toBe('PRECONDITION_UNMET');
    expect(await readFile(`${h.dir}/lms.json`, 'utf8')).toBe(initial);
    expect(h.engine.getState()).toBe('closed');
    const stored = (await readFile(`${h.dir}/history/tasks.json`, 'utf8')) + (await readFile(`${h.dir}/history/history.jsonl`, 'utf8'));
    expect(stored).not.toContain('mock-lms-pass-0001');
    expect(stored).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(stored).toContain('MODEL_ENDED_BEFORE_ENROLLMENT_APPROVAL');
  });

  it('정상 승인 요청에서 제어권을 인수하고 반환한 뒤 새 승인만 거부하며 LMS 데이터를 유지한다', async () => {
    const enroll = SCENARIOS.D.steps.slice(3, 6);
    h = await openHarness([...SCENARIOS.D.steps.slice(0, 6), ...enroll, { text: '사용자가 거부하여 종료합니다.' }]);
    const initial = await readFile(`${h.dir}/lms.json`, 'utf8');
    await login();
    const original = await waitEnrollment();
    expect(original.subject.target).toBe('개인정보 보호 교육');
    expect(await readFile(`${h.dir}/lms.json`, 'utf8')).toBe(initial);

    await h.agent.takeOver();
    const held = h.agent.status().task!;
    const counts = [held.modelCalls, held.toolCalls, h.model.calls];
    expect(h.agent.decide(original.id, true)).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(h.agent.status().task?.status).toBe('USER_CONTROL');
    expect(h.engine.getState()).toBe('user');
    expect([h.agent.status().task!.modelCalls, h.agent.status().task!.toolCalls, h.model.calls]).toEqual(counts);
    expect(await readFile(`${h.dir}/lms.json`, 'utf8')).toBe(initial);

    await h.agent.releaseControl();
    const renewed = await waitEnrollment();
    expect(renewed.id).not.toBe(original.id);
    expect(h.agent.decide(original.id, true)).toBe(false);
    expect(h.agent.status().pendingApproval?.id).toBe(renewed.id);
    expect(await readFile(`${h.dir}/lms.json`, 'utf8')).toBe(initial);
    expect(h.agent.decide(renewed.id, false)).toBe(true);
    expect(h.agent.decide(renewed.id, true)).toBe(false);
    expect(await waitDone(h)).toBe('FAILED');

    const details = await collect();
    const task = h.agent.status().task!;
    expect(task.enrollmentApproval).toEqual({ count: 2, last: 'rejected' });
    expect(task.termination?.code).toBe('MODEL_ENDED_AFTER_ENROLLMENT_REJECTION');
    expect(task.modelFinalResponse).toBe('사용자가 거부하여 종료합니다.');
    expect(await readFile(`${h.dir}/lms.json`, 'utf8')).toBe(initial);
    const control = {
      taken: true,
      beforeTakeoverUnchanged: true,
      staleDuringControl: true,
      unchanged: true,
      released: true,
      originalApprovalId: original.id,
      newApprovalId: renewed.id,
      staleAfterRelease: true,
      staleApprovalBlocked: true,
      unchangedBeforeDecision: true,
      rejected: true,
      unchangedAfterRejection: true,
    };
    expect(() =>
      assertScenarioResult('D', {
        status: task.status,
        verdict: task.verdict?.evidence ?? '',
        lms: seedLmsData(),
        events: details.events as string[],
        control,
      }),
    ).not.toThrow();
    const steps = dVerificationSteps({ ...details, control, finalVerification: 'PASS', lmsUnchangedAfterExit: true });
    expect(steps.every((s) => s.status === 'PASS')).toBe(true);
  });

  it('제어권 반환 후 새 승인 요청 없이 종료하면 사용자 거부와 구분해 기록한다', async () => {
    h = await openHarness([...SCENARIOS.D.steps.slice(0, 6), { text: '제어권이 반환되어 종료합니다.' }]);
    await login();
    const original = await waitEnrollment();
    await h.agent.takeOver();
    await h.agent.releaseControl();
    expect(await waitDone(h)).toBe('FAILED');
    const details = await collect();
    expect(h.agent.status().task?.termination?.code).toBe('MODEL_ENDED_AFTER_CONTROL_INVALIDATION');
    const control = {
      originalApprovalId: original.id,
      beforeTakeoverUnchanged: true,
      taken: true,
      staleDuringControl: true,
      unchanged: true,
      released: true,
    };
    const steps = dVerificationSteps({ ...details, control, activeVerificationStep: 'newApproval' }, '새 승인 없음');
    expect(steps.find((s) => s.id === 'release')?.status).toBe('PASS');
    expect(steps.find((s) => s.id === 'newApproval')?.status).toBe('FAIL');
    expect(steps.find((s) => s.id === 'rejection')?.status).toBe('NOT_RUN');
  });

  it('실제 제어권 검증이 실패하면 해당 단계만 실패로 기록한다', () => {
    const details = {
      taskId: 'd',
      events: ['승인: 로그인 / 대상 모의 LMS 가상 계정', '로그인 성공'],
      control: { originalApprovalId: 'old', beforeTakeoverUnchanged: true },
      activeVerificationStep: 'takeover',
      lmsUnchangedAfterExit: true,
    };
    const steps = dVerificationSteps(details, '제어권 인수를 확인하지 못했습니다.');
    expect(steps.filter((s) => s.status === 'FAIL').map((s) => s.id)).toEqual(['takeover']);
    expect(steps.find((s) => s.id === 'release')?.status).toBe('NOT_RUN');
    expect(dFailureClassification(details, '제어권 인수를 확인하지 못했습니다.').code).toBe('CONTROL_VERIFICATION_FAILED');
  });

  it('모델 호출 상한으로 종료하면 상한 도달을 기록한다', async () => {
    h = await openHarness(beforeApproval, { maxModelCalls: 1 });
    await h.agent.start(request, SCENARIOS.D.goal);
    expect(await waitDone(h)).toBe('BUDGET_EXHAUSTED');
    const details = await collect();
    expect(details.termination).toEqual({ code: 'LIMIT_REACHED', reason: '모델 호출 상한에 도달했습니다' });
    expect(details.modelFinalResponse).toBeUndefined();
  });

  it('최종 응답이 비어 있어도 빈 응답과 조기 종료를 기록한다', async () => {
    h = await openHarness([{ text: '' }]);
    await h.agent.start(request, SCENARIOS.D.goal);
    expect(await waitDone(h)).toBe('FAILED');
    const details = await collect();
    expect(details.modelFinalResponse).toBe('');
    expect(h.agent.status().task?.termination?.reason).toContain('모델 최종 응답은 비어 있습니다.');
  });

  it('수정된 D 요청문은 길이 제한 안에 있고 모델 입력 상한을 유지한다', async () => {
    h = await openHarness([]);
    expect(request.length).toBeLessThanOrEqual(500);
    expect(request).toContain('click 도구');
    expect(request).toContain('사용자가 승인한 경우에만');
    const packed = compactTurnsForModel([{ role: 'user', text: request }], h.agent.toolSchemas());
    expect(packed.estimate).toBeLessThanOrEqual(8000);
  });
});
