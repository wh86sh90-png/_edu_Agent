import { describe, expect, it } from 'vitest';
import { deadlineState, isOverdue } from '../../src/main/m2/deadlines';

describe('M2 기한', () => {
  it('기한 당일 23:59:59 KST는 초과가 아니다', () => {
    expect(isOverdue('2026-12-31', new Date('2026-12-31T23:59:59+09:00'))).toBe(false);
    expect(deadlineState('2026-12-31', new Date('2026-12-31T12:00:00+09:00'), null)).toBe('due_today');
  });

  it('기한 다음 날 00:00 KST부터 초과다', () => {
    expect(isOverdue('2026-12-31', new Date('2027-01-01T00:00:00+09:00'))).toBe(true);
    expect(deadlineState('2026-12-31', new Date('2027-01-01T00:00:00+09:00'), null)).toBe('overdue');
  });

  it('연도 변경 경계를 판정한다', () => {
    expect(deadlineState('2026-12-31', new Date('2026-12-31T23:59:59.999+09:00'), null)).toBe('due_today');
    expect(deadlineState('2027-01-01', new Date('2027-01-01T00:00:00+09:00'), null)).toBe('due_today');
  });

  it('완료 시각이 기한 안이면 기한 내 완료, 다음 날이면 기한 후 완료다', () => {
    expect(deadlineState('2026-06-01', new Date('2026-06-10T00:00:00+09:00'), '2026-06-01T23:59:59+09:00')).toBe('completed_on_time');
    expect(deadlineState('2026-06-01', new Date('2026-06-10T00:00:00+09:00'), '2026-06-02T00:00:00+09:00')).toBe('completed_late');
  });
});
