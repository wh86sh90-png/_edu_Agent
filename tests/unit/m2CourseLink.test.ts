import { describe, expect, it } from 'vitest';
import { linkCourseId } from '../../src/main/m2/browser/courseLink';
import type { TrainingCourse } from '../../src/shared/m2Types';

const courses: TrainingCourse[] = [
  {
    id: 'course-p201-2026',
    institutionId: 'inst-danjae-mock',
    externalCourseId: 'P-201',
    educationYear: 2026,
    title: '개인정보 보호 연수 2026',
    hours: 2,
    source: 'mock',
    checkedAt: '2026-03-02T00:00:00.000Z',
  },
  {
    id: 'course-p201-2027',
    institutionId: 'inst-danjae-mock',
    externalCourseId: 'P-201',
    educationYear: 2027,
    title: '개인정보 보호 연수 2027',
    hours: 2,
    source: 'mock',
    checkedAt: '2026-03-02T00:00:00.000Z',
  },
];

describe('교육연도별 과정 연결', () => {
  it('연도가 확인되면 같은 기관·같은 외부 과정 ID라도 해당 연도만 연결한다', () => {
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', 2026)).toBe('course-p201-2026');
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', 2027)).toBe('course-p201-2027');
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', 2025)).toBeNull();
  });

  it('연도를 확인할 수 없고 후보가 여러 개면 미연결이다', () => {
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', null)).toBeNull();
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', 0)).toBeNull();
  });

  it('연도를 확인할 수 없어도 후보가 하나면 그 과정에 연결한다', () => {
    expect(linkCourseId(courses.slice(0, 1), 'inst-danjae-mock', 'P-201', null)).toBe('course-p201-2026');
  });
});
