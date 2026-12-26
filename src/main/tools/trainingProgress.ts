import type { ToolDefinition } from '../providers/types';

/** 가상 데이터만 반환하는 테스트 도구. 실제 직원/교육 데이터와 무관하다. */
const FAKE_PROGRESS: Record<string, Record<string, number>> = {
  'EMP-0001': { 'SAFETY-101': 72, 'ETHICS-201': 100 },
  'EMP-0002': { 'SAFETY-101': 15 },
};

export const TRAINING_PROGRESS_TOOL: ToolDefinition = {
  name: 'get_training_progress',
  description: '가상 직원의 필수교육 과정 진도율(%)을 반환한다. (테스트용 가상 데이터)',
  parameters: {
    type: 'object',
    properties: {
      employee_id: { type: 'string', description: '가상 직원 ID 예: EMP-0001' },
      course_code: { type: 'string', description: '과정 코드 예: SAFETY-101' },
    },
    required: ['employee_id', 'course_code'],
    additionalProperties: false,
  },
};

export type ProgressResult =
  | { found: true; employee_id: string; course_code: string; progress_percent: number }
  | { found: false; employee_id: string; course_code: string };

export function getTrainingProgress(args: unknown): ProgressResult {
  if (typeof args !== 'object' || args === null) throw new Error('도구 인자는 객체여야 합니다');
  const { employee_id, course_code } = args as Record<string, unknown>;
  if (typeof employee_id !== 'string' || typeof course_code !== 'string') {
    throw new Error('employee_id, course_code 는 문자열이어야 합니다');
  }
  const value = FAKE_PROGRESS[employee_id]?.[course_code];
  return value === undefined
    ? { found: false, employee_id, course_code }
    : { found: true, employee_id, course_code, progress_percent: value };
}
