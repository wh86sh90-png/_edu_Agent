/** 모의 연수 포털. 실제 기관 주소와 실제 개인정보는 사용하지 않는다. */

export type MockInstitutionVariant = 'portal-a' | 'portal-b';

export interface MockInstitutionUser {
  id: string;
  password: string;
  displayName: string;
  employeeNo: string;
  phone: string;
  email: string;
}

export interface MockInstitutionCourse {
  id: string;
  title: string;
  hours: number;
  year: number;
}

export interface MockInstitutionEnrollment {
  userId: string;
  courseId: string;
  progressPercent: number | null;
  completed: boolean;
}

export interface MockInstitutionSeed {
  users: MockInstitutionUser[];
  courses: MockInstitutionCourse[];
  enrollments: MockInstitutionEnrollment[];
}
