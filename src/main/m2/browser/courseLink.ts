import type { TrainingCourse } from '../../../shared/m2Types';

/** 화면에서 확인한 교육연도. 없거나 범위 밖이면 미확인이다. */
export function confirmedEducationYear(year: number | null | undefined): number | null {
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 2000 || year > 2100) return null;
  return year;
}

/**
 * 기관·외부 과정 ID·교육연도로 M2-1 과정을 고른다.
 * 연도가 확인되면 그 연도만 연결한다.
 * 연도를 확인할 수 없고 후보가 여러 개면 미연결이다.
 */
export function linkCourseId(
  courses: TrainingCourse[],
  institutionId: string,
  externalCourseId: string,
  educationYear: number | null | undefined,
): string | null {
  const candidates = courses.filter((course) => course.institutionId === institutionId && course.externalCourseId === externalCourseId);
  const year = confirmedEducationYear(educationYear);
  if (year !== null) return candidates.find((course) => course.educationYear === year)?.id ?? null;
  if (candidates.length === 1) return candidates[0]?.id ?? null;
  return null;
}
