import type { LmsData } from './types';
import { DEFAULT_FLAGS } from './types';

/** 초기 가상 데이터. 사용자·과정·자격증명은 모두 가상이다. */
export function seedData(): LmsData {
  return {
    users: [{ id: 'EMP-0001', name: '가상 직원 1', password: 'mock-lms-pass-0001' }],
    courses: [
      { id: 'C-101', title: '개인정보 보호 교육', category: '필수', description: '개인정보 보호 기본 과정', capacity: 30, closed: false, videoSeconds: 120 },
      { id: 'C-102', title: '산업안전 교육', category: '필수', description: '산업안전 기본 과정', capacity: 30, closed: false, videoSeconds: 120 },
      { id: 'C-103', title: '청렴 교육', category: '필수', description: '청렴 기본 과정(모집 마감)', capacity: 30, closed: true, videoSeconds: 120 },
      { id: 'C-104', title: '정보보안 교육', category: '선택', description: '정보보안 기본 과정', capacity: 1, closed: false, videoSeconds: 120 },
    ],
    enrollments: [
      // 이미 수강 중인 과정: 진도 40%, 미이수
      { userId: 'EMP-0001', courseId: 'C-102', enrolledAt: 0, progress: 40, completed: false, resumeSeconds: 30 },
      // 이수를 마친 과정: 이수증 발급 가능
      { userId: 'EMP-0001', courseId: 'C-104', enrolledAt: 0, progress: 100, completed: true, resumeSeconds: 0 },
    ],
    flags: { ...DEFAULT_FLAGS },
  };
}
