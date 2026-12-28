import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiBudget } from '../../src/main/net/apiBudget';
import {
  approvalAction,
  assertRemainingLiveBudget,
  assertScenarioResult,
  assertLiveScenario,
  LIVE_RUN_LIMITS,
  seedLmsData,
} from '../../scripts/m1-integration-plan.mjs';

const login = ['승인: 로그인 / 대상 모의 LMS 가상 계정', '로그인 성공'];

describe('B~E LIVE 개별 실행 준비', () => {
  it('B~E 는 해당 시나리오의 별도 승인이 있을 때만 하나씩 허용한다', () => {
    for (const id of ['B', 'C', 'D', 'E']) {
      expect(() => assertLiveScenario(true, id)).toThrow();
      const env = { AI_LAB_ALLOW_M1_SCENARIO: `USER_APPROVED_COST:${id}` };
      expect(() => assertLiveScenario(true, id, env)).not.toThrow();
      for (const other of ['B', 'C', 'D', 'E'].filter((x) => x !== id)) {
        expect(() => assertLiveScenario(true, other, env)).toThrow();
      }
      expect(() => assertLiveScenario(true, 'all', env)).toThrow();
    }
    expect(() => assertLiveScenario(true, 'A')).not.toThrow();
  });

  it('누적 예산이 줄어들거나 상한에 도달하면 시작하지 않는다', () => {
    expect(() => assertRemainingLiveBudget('B', { requests: 59, costUsd: 0.006807 })).not.toThrow();
    expect(() => assertRemainingLiveBudget('B', { requests: 0, costUsd: 0 })).toThrow(/59/);
    expect(() => assertRemainingLiveBudget('E', { requests: 80, costUsd: 0.01 })).toThrow();
    expect(() => assertRemainingLiveBudget('E', { requests: 60, costUsd: 0.2 })).toThrow();
  });

  it('B~E LIVE 는 로그인만 승인하고 수강 신청은 거부한다', () => {
    for (const id of ['B', 'C', 'D', 'E']) {
      expect(approvalAction(id, '승인 요청: 로그인 / 대상 모의 LMS 가상 계정', 'live')).toBe('approve');
      for (const target of ['개인정보 보호 교육', '산업안전 교육', '청렴 교육', '정보보안 교육']) {
        expect(approvalAction(id, `승인 요청: "수강 신청" 클릭(상태 변경) / 대상 ${target}`, 'live')).toBe('reject');
      }
    }
  });

  it('B 는 진도율 조회와 기존 신청 상태 유지를 확인한다', () => {
    const base = {
      mode: 'live',
      status: 'SUCCEEDED',
      verdict: '확인 로그인 성공. 과정 C-102 공식 진도율 40% (LMS 조회)',
      lms: seedLmsData(),
      events: [...login, '이동 /my', '화면 확인 http://127.0.0.1:1234/my (요소 6개)'],
    };
    expect(() => assertScenarioResult('B', base)).not.toThrow();
    expect(() => assertScenarioResult('B', { ...base, events: login })).toThrow(/진도율 화면/);
    const changed = seedLmsData();
    changed.enrollments[0]!.progress = 50;
    expect(() => assertScenarioResult('B', { ...base, lms: changed })).toThrow(/40%/);
    const extra = seedLmsData();
    extra.enrollments.push({ userId: 'EMP-0001', courseId: 'C-101', progress: 0, completed: false });
    expect(() => assertScenarioResult('B', { ...base, lms: extra })).toThrow(/신청 내역/);
  });

  it('C 는 마감 화면을 확인한 경우에만 예상된 미신청을 성공으로 판정한다', () => {
    const base = {
      mode: 'live',
      status: 'FAILED',
      verdict: '미확인 로그인 성공. 나의 강의실에 과정 C-103 신청 내역 없음',
      lms: seedLmsData(),
      events: [...login, '이동 /courses/C-103', '화면 확인 http://127.0.0.1:1234/courses/C-103 (요소 3개)'],
    };
    expect(() => assertScenarioResult('C', base)).not.toThrow();
    expect(() => assertScenarioResult('C', { ...base, events: login })).toThrow(/C-103/);
    expect(() => assertScenarioResult('C', { ...base, status: 'BUDGET_EXHAUSTED' })).toThrow();
    expect(() => assertScenarioResult('C', { ...base, verdict: '미확인 로그인 실패: 자격증명 오류' })).toThrow();
  });

  it('D 는 제어권 인수와 반환 후 재개를 확인한다', () => {
    const base = {
      mode: 'live',
      status: 'FAILED',
      verdict: '미확인 로그인 성공. 나의 강의실에 과정 C-101 신청 내역 없음',
      lms: seedLmsData(),
      control: { taken: true, unchanged: true, released: true },
      events: [
        ...login,
        'USER_CONTROL: 제어권 인수',
        'RUNNING: 제어권이 반환되어 새 화면 상태를 기준으로 재개합니다',
        '모델 응답: 도구 호출 0건',
        '확인 실패: 로그인 성공. 나의 강의실에 과정 C-101 신청 내역 없음',
      ],
    };
    expect(() => assertScenarioResult('D', base)).not.toThrow();
    expect(() => assertScenarioResult('D', { ...base, control: { taken: true, unchanged: false, released: true } })).toThrow(/제어권/);
    expect(() => assertScenarioResult('D', { ...base, events: base.events.filter((e) => !e.startsWith('모델 응답')) })).toThrow(/재개/);
    expect(() => assertScenarioResult('D', { ...base, status: 'BUDGET_EXHAUSTED' })).toThrow();
  });

  it('E 는 이번 실행에서 저장된 PDF 파일을 확인해야 한다', () => {
    const base = { mode: 'live', status: 'SUCCEEDED', lms: seedLmsData(), events: login, pdfCourseIds: ['C-104'] };
    expect(() => assertScenarioResult('E', { ...base, pdfFileVerified: true })).not.toThrow();
    expect(() => assertScenarioResult('E', base)).toThrow(/PDF/);
    expect(() => assertScenarioResult('E', { ...base, pdfCourseIds: ['C-102'], pdfFileVerified: true })).toThrow(/PDF/);
  });

  it('시나리오별 호출 상한은 전송 전에 차단하고 기존 누적 사용량을 유지한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'm1-run-limit-'));
    try {
      const file = join(dir, 'budget.json');
      const initial = { version: 1, requests: 59, catalogRequests: 0, costMicroUsd: 6807, inputTokens: 10, outputTokens: 2, unsettled: 0, reservations: {} };
      await writeFile(file, JSON.stringify(initial));
      const limits = { maxRequests: 80, maxCatalogRequests: 0, maxCostUsd: 0.2 };
      const budget = new ApiBudget(file, limits, 2);
      await budget.reserveInference(100);
      await budget.reserveInference(100);
      await expect(budget.reserveInference(100)).rejects.toThrow(/이번 시나리오/);
      expect(JSON.parse(await readFile(file, 'utf8')).requests).toBe(61);

      await writeFile(file, JSON.stringify({ ...initial, requests: 80 }));
      const next = new ApiBudget(file, limits, LIVE_RUN_LIMITS.B);
      await expect(next.reserveInference(100)).rejects.toThrow(/80/);
      expect(JSON.parse(await readFile(file, 'utf8')).requests).toBe(80);

      const invalid = new ApiBudget(file, limits, 0);
      await writeFile(file, JSON.stringify(initial));
      await expect(invalid.reserveInference(100)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
