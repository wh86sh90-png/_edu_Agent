import { hashPassword } from './passwords';
import { EDUCATION_SCHEMA_VERSION, type EducationSnapshot, type InstitutionFeature, type TrainingInstitution } from '../../shared/m2Types';

const FEATURES: InstitutionFeature[] = [
  'searchCourses',
  'getCourse',
  'getEnrollment',
  'apply',
  'getProgress',
  'getCompletion',
  'getCertificate',
];

function caps(allowed: boolean): TrainingInstitution['capabilities'] {
  return Object.fromEntries(FEATURES.map((f) => [f, allowed])) as TrainingInstitution['capabilities'];
}

/** 가상 조직·계정·모의 과정. 실제 직원 정보는 없다. */
export function seedEducation(now = new Date('2026-03-02T00:00:00+09:00')): EducationSnapshot {
  const at = now.toISOString();
  const adminPw = hashPassword('mock-admin-pass');
  const learnerPw = hashPassword('mock-learner-pass');
  const learner2Pw = hashPassword('mock-learner-pass');
  return {
    schemaVersion: EDUCATION_SCHEMA_VERSION,
    organizations: [
      { id: 'org-office', name: '가상교육청', parentId: null },
      { id: 'org-school-a', name: '가상초등학교', parentId: 'org-office' },
      { id: 'org-school-b', name: '가상중학교', parentId: 'org-office' },
    ],
    users: [
      {
        id: 'user-admin',
        loginId: 'admin',
        displayName: '가상 관리자',
        role: 'central_admin',
        organizationId: 'org-office',
        jobType: 'admin',
        active: true,
        passwordSalt: adminPw.salt,
        passwordHash: adminPw.hash,
      },
      {
        id: 'user-learner-1',
        loginId: 'learner1',
        displayName: '가상 교원 1',
        role: 'learner',
        organizationId: 'org-school-a',
        jobType: 'teacher',
        active: true,
        passwordSalt: learnerPw.salt,
        passwordHash: learnerPw.hash,
      },
      {
        id: 'user-learner-2',
        loginId: 'learner2',
        displayName: '가상 직원 2',
        role: 'learner',
        organizationId: 'org-school-b',
        jobType: 'staff',
        active: true,
        passwordSalt: learner2Pw.salt,
        passwordHash: learner2Pw.hash,
      },
    ],
    institutions: [
      {
        id: 'inst-danjae-mock',
        name: '충청북도단재교육연수원(모의)',
        platform: 'baeumnuri',
        adapterId: 'baeumnuri-mock',
        referenceUrl: 'https://edu.cbe.go.kr/',
        enabled: true,
        liveAutomationEnabled: false,
        capabilities: caps(true),
        reviewNote: 'M2-1 모의 어댑터. 실제 기관 자동화는 비활성.',
      },
      {
        id: 'inst-other-mock',
        name: '가상 제2연수원(모의)',
        platform: 'mock',
        adapterId: 'generic-mock',
        referenceUrl: 'https://example.invalid/',
        enabled: true,
        liveAutomationEnabled: false,
        capabilities: { ...caps(true), apply: false },
        reviewNote: '신청 기능 미허용 시험용.',
      },
    ],
    courses: [
      {
        id: 'course-danjae-privacy-2026',
        institutionId: 'inst-danjae-mock',
        externalCourseId: 'DJ-PRIV-01',
        educationYear: 2026,
        title: '개인정보 보호 연수',
        hours: 2,
        source: 'mock',
        checkedAt: at,
      },
      {
        id: 'course-other-privacy-2026',
        institutionId: 'inst-other-mock',
        externalCourseId: 'OT-PRIV-01',
        educationYear: 2026,
        title: '개인정보 보호 공통과정',
        hours: 2,
        source: 'mock',
        checkedAt: at,
      },
      {
        id: 'course-portal-a-p201-2026',
        institutionId: 'inst-danjae-mock',
        externalCourseId: 'P-201',
        educationYear: 2026,
        title: '개인정보 보호 연수',
        hours: 2,
        source: 'mock',
        checkedAt: at,
      },
      {
        id: 'course-portal-b-q301-2026',
        institutionId: 'inst-other-mock',
        externalCourseId: 'Q-301',
        educationYear: 2026,
        title: '정보보안 공통과정',
        hours: 3,
        source: 'mock',
        checkedAt: at,
      },
    ],
    topics: [
      {
        id: 'topic-privacy-2026',
        educationYear: 2026,
        title: '개인정보 보호 교육',
        description: '가상 필수교육',
        requiredHours: 2,
        completionDeadline: '2026-12-31',
        certificateSubmissionDeadline: '2027-01-15',
        targets: [{ kind: 'all' }],
        active: true,
        revision: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
    topicRevisions: [],
    recognitions: [
      {
        id: 'rec-danjae',
        topicId: 'topic-privacy-2026',
        courseId: 'course-danjae-privacy-2026',
        active: true,
        recognizedAt: at,
      },
      {
        id: 'rec-other',
        topicId: 'topic-privacy-2026',
        courseId: 'course-other-privacy-2026',
        active: true,
        recognizedAt: at,
      },
    ],
    assignments: [
      {
        id: 'asg-1',
        topicId: 'topic-privacy-2026',
        educationYear: 2026,
        userId: 'user-learner-1',
        assignedAt: at,
        active: true,
      },
      {
        id: 'asg-2',
        topicId: 'topic-privacy-2026',
        educationYear: 2026,
        userId: 'user-learner-2',
        assignedAt: at,
        active: true,
      },
    ],
    records: [
      {
        id: 'recd-1',
        assignmentId: 'asg-1',
        userId: 'user-learner-1',
        topicId: 'topic-privacy-2026',
        courseId: null,
        topicSubmission: { status: 'not_submitted', evidenceCourseId: null, submittedAt: null },
        updatedAt: at,
      },
      {
        id: 'recd-2',
        assignmentId: 'asg-2',
        userId: 'user-learner-2',
        topicId: 'topic-privacy-2026',
        courseId: null,
        topicSubmission: { status: 'not_submitted', evidenceCourseId: null, submittedAt: null },
        updatedAt: at,
      },
    ],
    courseResults: [],
    fulfillmentSettings: { hoursAggregation: 'single_recognized_course' },
    learningSupport: [
      { userId: 'user-learner-1', enabled: false, updatedAt: at },
      { userId: 'user-learner-2', enabled: false, updatedAt: at },
    ],
    audit: [],
    browserLookups: [],
  };
}
