/** 기한은 Asia/Seoul 달력 날짜로 관리한다. 기한 다음 날 00:00부터 초과로 판정한다. */

const SEOUL = 'Asia/Seoul';

export function seoulDateParts(now: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SEOUL,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

export function seoulYmd(now: Date): string {
  const p = seoulDateParts(now);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function parseYmd(value: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new Error('기한은 YYYY-MM-DD 형식이어야 합니다.');
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error('존재하지 않는 날짜입니다.');
  }
  return { year, month, day };
}

/** 기한 다음 날 00:00 Asia/Seoul의 UTC epoch ms */
export function deadlineOverdueAt(deadlineYmd: string): number {
  const { year, month, day } = parseYmd(deadlineYmd);
  // Asia/Seoul은 고정 UTC+9. 다음 날 00:00 KST = 전날 15:00 UTC.
  return Date.UTC(year, month - 1, day + 1, 0, 0, 0) - 9 * 60 * 60 * 1000;
}

export function isOverdue(deadlineYmd: string, now: Date): boolean {
  return now.getTime() >= deadlineOverdueAt(deadlineYmd);
}

export function deadlineState(deadlineYmd: string, now: Date, completedAt: string | null): import('../../shared/m2Types').DeadlineState {
  parseYmd(deadlineYmd);
  if (completedAt) {
    const completed = new Date(completedAt);
    if (Number.isNaN(completed.getTime())) throw new Error('완료 시각이 올바르지 않습니다.');
    return completed.getTime() >= deadlineOverdueAt(deadlineYmd) ? 'completed_late' : 'completed_on_time';
  }
  if (isOverdue(deadlineYmd, now)) return 'overdue';
  if (seoulYmd(now) === deadlineYmd) return 'due_today';
  return 'upcoming';
}
