import type { MockInstitutionSeed, MockInstitutionVariant } from './types';

export function seedMockInstitution(variant: MockInstitutionVariant): MockInstitutionSeed {
  if (variant === 'portal-b') {
    return {
      users: [
        { id: 'learner-b', password: 'mock-portal-pass-b', displayName: '가상학습자B', employeeNo: 'MOCK-2002', phone: '010-0000-2002', email: 'learner-b@example.test' },
      ],
      courses: [
        { id: 'Q-301', title: '정보보안 공통과정', hours: 3, year: 2026 },
        { id: 'Q-302', title: '청렴 공통과정', hours: 2, year: 2026 },
      ],
      enrollments: [{ userId: 'learner-b', courseId: 'Q-301', progressPercent: 20, completed: false }],
    };
  }
  return {
    users: [
      { id: 'learner-a', password: 'mock-portal-pass-a', displayName: '가상학습자A', employeeNo: 'MOCK-1001', phone: '010-0000-1001', email: 'learner-a@example.test' },
      { id: 'learner-a2', password: 'mock-portal-pass-a2', displayName: '가상학습자A2', employeeNo: 'MOCK-1002', phone: '010-0000-1002', email: 'learner-a2@example.test' },
    ],
    courses: [
      { id: 'P-201', title: '개인정보 보호 연수', hours: 2, year: 2026 },
      { id: 'P-202', title: '산업안전 연수', hours: 4, year: 2026 },
    ],
    enrollments: [
      { userId: 'learner-a', courseId: 'P-201', progressPercent: null, completed: false },
      { userId: 'learner-a2', courseId: 'P-202', progressPercent: 55, completed: false },
    ],
  };
}
