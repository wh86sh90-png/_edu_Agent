import { describe, expect, it } from 'vitest';
import { getTrainingProgress } from '../../src/main/tools/trainingProgress';

describe('가상 교육진도 도구', () => {
  it('EMP-0001 / SAFETY-101 은 72%', () => {
    expect(getTrainingProgress({ employee_id: 'EMP-0001', course_code: 'SAFETY-101' })).toEqual({
      found: true,
      employee_id: 'EMP-0001',
      course_code: 'SAFETY-101',
      progress_percent: 72,
    });
  });
  it('없는 대상은 found:false', () => {
    expect(getTrainingProgress({ employee_id: 'EMP-9999', course_code: 'X' }).found).toBe(false);
  });
  it('잘못된 인자는 예외', () => {
    expect(() => getTrainingProgress(null)).toThrow();
    expect(() => getTrainingProgress({ employee_id: 1 })).toThrow();
  });
});
