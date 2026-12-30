import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MockLmsAdapter } from '../../src/main/m2/adapters';
import { createM2Budget, isM2LiveAllowed, M1_BUDGET_FILE, M2_BUDGET_FILE, M2_BUDGET_LIMITS } from '../../src/main/m2/budget';
import { JsonEducationRepository } from '../../src/main/m2/jsonRepository';
import { MemoryEducationRepository } from '../../src/main/m2/memoryRepository';
import { seedEducation } from '../../src/main/m2/seed';
import { EducationService } from '../../src/main/m2/service';
import type { EducationRepository } from '../../src/main/m2/repository';

function adapters() {
  const danjae = new MockLmsAdapter('baeumnuri-mock', [
    { externalCourseId: 'DJ-PRIV-01', educationYear: 2026, title: '개인정보 보호 연수', hours: 2 },
  ]);
  const other = new MockLmsAdapter('generic-mock', [
    { externalCourseId: 'OT-PRIV-01', educationYear: 2026, title: '개인정보 보호 공통과정', hours: 2 },
  ]);
  return { danjae, other, map: new Map([[danjae.adapterId, danjae], [other.adapterId, other]]) };
}

async function ready(repo: EducationRepository, now = () => new Date('2026-06-01T00:00:00+09:00')) {
  const a = adapters();
  const svc = new EducationService(repo, a.map, now);
  const admin = await svc.login(1, 'admin', 'mock-admin-pass');
  const learner = await svc.login(2, 'learner1', 'mock-learner-pass');
  return { svc, admin, learner, ...a };
}

describe('M2-1 교육 관리', () => {
  it('관리자와 일반 사용자 권한을 구분한다', async () => {
    const { svc, admin, learner } = await ready(new MemoryEducationRepository(seedEducation()));
    await expect(svc.listAdmin(learner.sessionId, 2)).rejects.toThrow('관리자만');
    const listed = await svc.listAdmin(admin.sessionId, 1);
    expect(listed.topics[0]?.title).toBe('개인정보 보호 교육');
    await expect(svc.topicsForUser(learner.sessionId, 2, 'user-learner-2')).rejects.toThrow('다른 사용자');
  });

  it('한 주제에 여러 기관 과정을 인정하고 과정 중복을 막는다', async () => {
    const { svc, admin } = await ready(new MemoryEducationRepository(seedEducation()));
    const listed = await svc.listAdmin(admin.sessionId, 1);
    expect(listed.recognitions).toHaveLength(2);
    await expect(svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock',
      externalCourseId: 'DJ-PRIV-01',
      educationYear: 2026,
      title: '중복',
      hours: 1,
    })).rejects.toThrow('이미 있습니다');
    const nextYear = await svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock',
      externalCourseId: 'DJ-PRIV-01',
      educationYear: 2027,
      title: '다음 연도',
      hours: 1,
    });
    expect(nextYear.educationYear).toBe(2027);
  });

  it('기준을 바꿔도 기존 이수 이력과 변경 이력을 보존한다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae } = await ready(repo);
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied',
      progressPercent: 100,
      completionStatus: 'completed',
      completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.saveTopic(admin.sessionId, 1, {
      id: 'topic-privacy-2026',
      educationYear: 2026,
      title: '개인정보 보호 교육',
      description: '기한 변경',
      requiredHours: 2,
      completionDeadline: '2026-11-30',
      certificateSubmissionDeadline: '2026-12-15',
      targets: [{ kind: 'all' }],
    });
    const mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.completionStatus).toBe('completed');
    expect(mine[0]?.completionDeadline).toBe('2026-11-30');
    const listed = await svc.listAdmin(admin.sessionId, 1);
    expect(listed.revisions).toHaveLength(1);
    expect(listed.revisions[0]?.snapshot.completionDeadline).toBe('2026-12-31');
  });

  it('진도 미확인과 0%를 구분하고 신청 대기와 신청 완료를 구분한다', async () => {
    const { svc, learner, danjae } = await ready(new MemoryEducationRepository(seedEducation()));
    let mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.progressPercent).toBeNull();
    expect(mine[0]?.applicationStatus).toBe('not_applied');
    await svc.mockApply(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.applicationStatus).toBe('pending');
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, { applicationStatus: 'applied', progressPercent: 0 });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.applicationStatus).toBe('applied');
    expect(mine[0]?.progressPercent).toBe(0);
    expect(mine[0]?.progressSource?.source).toBe('mock');
  });

  it('진도 100%여도 공식 이수가 아니면 이수 완료로 기록하지 않는다', async () => {
    const { svc, learner, danjae } = await ready(new MemoryEducationRepository(seedEducation()));
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied',
      progressPercent: 100,
      completionStatus: 'not_completed',
    });
    const view = await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    expect(view.progressPercent).toBe(100);
    expect(view.completionStatus).toBe('not_completed');
  });

  it('이수증 등록, 검증, 제출, 반려를 분리한다', async () => {
    const { svc, admin, learner, danjae } = await ready(new MemoryEducationRepository(seedEducation()));
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied',
      progressPercent: 100,
      completionStatus: 'completed',
      completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await expect(svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'verify')).rejects.toThrow('관리자만');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'reject', '서류 미비');
    let mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.certificateStatus).toBe('rejected');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'verify');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'submit');
    mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.certificateStatus).toBe('submitted');
    expect(mine[0]?.topicSubmissionStatus).toBe('submitted');
    expect(mine[0]?.submissionEvidenceCourseId).toBe('course-danjae-privacy-2026');
    expect(mine[0]?.submittedAt).toBe('2026-05-31T15:00:00.000Z');
    expect(mine[0]?.completionStatus).toBe('completed');
  });

  it('미허용 기능은 어댑터를 호출하지 않는다', async () => {
    const { svc, learner, other } = await ready(new MemoryEducationRepository(seedEducation()));
    const before = other.calls;
    await expect(svc.mockApply(learner.sessionId, 2, 'asg-1', 'course-other-privacy-2026')).rejects.toThrow('허용되지 않은');
    expect(other.calls).toBe(before);
  });

  it('학습 지원은 기본 비활성화이고 끄면 요청을 차단한다', async () => {
    const { svc, learner } = await ready(new MemoryEducationRepository(seedEducation()));
    expect(await svc.learningSupport(learner.sessionId, 2)).toBe(false);
    await expect(svc.requestLearningSupport(learner.sessionId, 2)).rejects.toThrow('비활성화');
    await svc.setLearningSupport(learner.sessionId, 2, true);
    await expect(svc.requestLearningSupport(learner.sessionId, 2)).rejects.toThrow('모델 호출을 실행하지 않습니다');
  });

  it('전체·기관·직종·개인 배정을 구분한다', async () => {
    const { svc, admin } = await ready(new MemoryEducationRepository(seedEducation()));
    const jobTopic = await svc.saveTopic(admin.sessionId, 1, {
      educationYear: 2026,
      title: '교원 전용 교육',
      description: '직종 배정',
      requiredHours: 1,
      completionDeadline: '2026-12-31',
      certificateSubmissionDeadline: '2027-01-15',
      targets: [{ kind: 'job', jobType: 'teacher' }],
    });
    const listed = await svc.listAdmin(admin.sessionId, 1);
    const assigned = listed.records.filter((r) => r.topicId === jobTopic.id);
    expect(assigned).toHaveLength(1);
    const learner = await svc.login(3, 'learner1', 'mock-learner-pass');
    const mine = await svc.myTopics(learner.sessionId, 3);
    expect(mine.some((t) => t.topicId === jobTopic.id)).toBe(true);
    const staff = await svc.login(4, 'learner2', 'mock-learner-pass');
    const staffTopics = await svc.myTopics(staff.sessionId, 4);
    expect(staffTopics.some((t) => t.topicId === jobTopic.id)).toBe(false);
  });

  it('기한을 바꾸면 이수기한과 제출기한 상태가 각각 다시 계산된다', async () => {
    const { svc, admin, learner } = await ready(new MemoryEducationRepository(seedEducation()), () => new Date('2027-01-02T00:00:00+09:00'));
    let mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.completionDeadlineState).toBe('overdue');
    expect(mine[0]?.submissionDeadlineState).toBe('upcoming');
    await svc.saveTopic(admin.sessionId, 1, {
      id: 'topic-privacy-2026',
      educationYear: 2026,
      title: '개인정보 보호 교육',
      description: '기한 변경',
      requiredHours: 2,
      completionDeadline: '2027-01-31',
      certificateSubmissionDeadline: '2027-01-01',
      targets: [{ kind: 'all' }],
    });
    mine = await svc.myTopics(learner.sessionId, 2);
    expect(mine[0]?.completionDeadlineState).toBe('upcoming');
    expect(mine[0]?.submissionDeadlineState).toBe('overdue');
    expect(mine[0]?.completionStatus).toBe('not_completed');
  });

  it('수동 등록 과정의 출처와 확인 시각을 기록한다', async () => {
    const { svc, admin } = await ready(new MemoryEducationRepository(seedEducation()));
    const course = await svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock',
      externalCourseId: 'DJ-PRIV-02',
      educationYear: 2026,
      title: '추가 과정',
      hours: 1,
    });
    expect(course.source).toBe('user_manual');
    expect(course.checkedAt).toBe('2026-05-31T15:00:00.000Z');
  });

  it('일반 사용자는 다른 사용자의 모의 현황을 바꿀 수 없다', async () => {
    const { svc, learner } = await ready(new MemoryEducationRepository(seedEducation()));
    await expect(svc.mockApply(learner.sessionId, 2, 'asg-2', 'course-danjae-privacy-2026')).rejects.toThrow('다른 사용자');
  });

  it('조직별 현황을 집계한다', async () => {
    const { svc, admin } = await ready(new MemoryEducationRepository(seedEducation()));
    const rows = await svc.orgSummary(admin.sessionId, 1, 2026);
    const school = rows.find((r) => r.organizationId === 'org-school-a');
    expect(school?.assigned).toBe(1);
    expect(school?.notApplied).toBe(1);
  });

  it('손상된 저장 파일을 초기화하지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-store-'));
    const file = join(dir, 'education.json');
    writeFileSync(file, '{broken');
    const repo = new JsonEducationRepository(file, () => seedEducation());
    await expect(repo.load()).rejects.toThrow('손상');
    expect(readFileSync(file, 'utf8')).toBe('{broken');
  });

  it('스키마 버전이 다르면 기존 파일을 덮어쓰지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-schema-'));
    const file = join(dir, 'education.json');
    const raw = JSON.stringify({ ...seedEducation(), schemaVersion: 99 });
    writeFileSync(file, raw);
    const repo = new JsonEducationRepository(file, () => seedEducation());
    await expect(repo.load()).rejects.toThrow('손상');
    expect(readFileSync(file, 'utf8')).toBe(raw);
  });

  it('메모리 저장소와 JSON 저장소에서 같은 조회가 된다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-json-'));
    const json = new JsonEducationRepository(join(dir, 'education.json'), () => seedEducation());
    const mem = new MemoryEducationRepository(seedEducation());
    for (const repo of [json, mem]) {
      const { svc, learner } = await ready(repo);
      const mine = await svc.myTopics(learner.sessionId, 2);
      expect(mine[0]?.title).toBe('개인정보 보호 교육');
    }
  });

  it('교육연도를 바꾸면 이전 이수 실적이 새 연도로 넘어가지 않는다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae } = await ready(repo);
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await expect(svc.saveTopic(admin.sessionId, 1, {
      id: 'topic-privacy-2026', educationYear: 2027, title: '개인정보 보호 교육', description: '연도 변경',
      requiredHours: 2, completionDeadline: '2027-12-31', certificateSubmissionDeadline: '2028-01-15', targets: [{ kind: 'all' }],
    })).rejects.toThrow('교육연도는 변경할 수 없습니다');
    const next = await svc.saveTopic(admin.sessionId, 1, {
      educationYear: 2027, title: '개인정보 보호 교육', description: '2027',
      requiredHours: 2, completionDeadline: '2027-12-31', certificateSubmissionDeadline: '2028-01-15', targets: [{ kind: 'all' }],
    });
    const mine = await svc.myTopics(learner.sessionId, 2);
    const previous = mine.find((t) => t.topicId === 'topic-privacy-2026');
    const fresh = mine.find((t) => t.topicId === next.id);
    expect(previous?.completionStatus).toBe('completed');
    expect(previous?.certificateStatus).toBe('registered');
    expect(fresh?.educationYear).toBe(2027);
    expect(fresh?.completionStatus).toBe('not_completed');
    expect(fresh?.certificateStatus).toBe('not_registered');
    const summary = await svc.orgSummary(admin.sessionId, 1, 2027);
    expect(summary.find((r) => r.organizationId === 'org-school-a')?.completed).toBe(0);
    const data = await repo.load();
    expect(data.courseResults.some((r) => r.courseId === 'course-danjae-privacy-2026' && r.certificate.status === 'registered')).toBe(true);
  });

  it('비인정 과정과 비활성 배정은 어댑터 호출 전에 차단한다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae } = await ready(repo);
    const extra = await svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock', externalCourseId: 'DJ-OTHER', educationYear: 2026, title: '비인정', hours: 1,
    });
    const before = danjae.calls;
    await expect(svc.mockApply(learner.sessionId, 2, 'asg-1', extra.id)).rejects.toThrow('인정되지 않은');
    await expect(svc.syncFromMock(learner.sessionId, 2, 'asg-1', extra.id)).rejects.toThrow('인정되지 않은');
    const data = await repo.load();
    const assignment = data.assignments.find((a) => a.id === 'asg-1');
    if (assignment) assignment.active = false;
    await repo.save(data);
    await expect(svc.mockApply(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026')).rejects.toThrow('비활성');
    expect(danjae.calls).toBe(before);
  });

  it('과정을 바꿔도 이전 과정의 이수와 이수증을 보존한다', async () => {
    const { svc, learner, danjae, other } = await ready(new MemoryEducationRepository(seedEducation()));
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    other.setOfficialState('user-learner-1', 'OT-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 10, completionStatus: 'not_completed',
    });
    const view = await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-other-privacy-2026');
    expect(view.courseCompletionStatus).toBe('not_completed');
    expect(view.completionStatus).toBe('completed');
    expect(view.certificateStatus).toBe('not_registered');
    expect(view.topicSubmissionStatus).toBe('not_submitted');
    const listed = await svc.topicsForUser(learner.sessionId, 2, 'user-learner-1');
    expect(listed[0]?.completionStatus).toBe('completed');
  });

  it('인정 과정 A를 제출한 뒤 과정 B로 바꿔도 주제 제출과 조직 집계가 유지된다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae, other } = await ready(repo);
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'verify');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'submit');
    const before = await svc.orgSummary(admin.sessionId, 1, 2026);
    expect(before.find((r) => r.organizationId === 'org-school-a')?.submitted).toBe(1);
    const submittedAt = (await svc.myTopics(learner.sessionId, 2))[0]?.submittedAt;
    other.setOfficialState('user-learner-1', 'OT-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 10, completionStatus: 'not_completed',
    });
    const view = await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-other-privacy-2026');
    expect(view.certificateStatus).toBe('not_registered');
    expect(view.courseCompletionStatus).toBe('not_completed');
    expect(view.completionStatus).toBe('completed');
    expect(view.topicSubmissionStatus).toBe('submitted');
    expect(view.submissionEvidenceCourseId).toBe('course-danjae-privacy-2026');
    expect(view.submittedAt).toBe(submittedAt);
    const after = await svc.orgSummary(admin.sessionId, 1, 2026);
    expect(after.find((r) => r.organizationId === 'org-school-a')?.submitted).toBe(1);
    expect(after.find((r) => r.organizationId === 'org-school-a')?.completed).toBe(1);
    const data = await repo.load();
    const previous = data.courseResults.find((r) => r.courseId === 'course-danjae-privacy-2026');
    expect(previous?.certificate.status).toBe('submitted');
    expect(data.records.find((r) => r.assignmentId === 'asg-1')?.topicSubmission).toEqual({
      status: 'submitted',
      evidenceCourseId: 'course-danjae-privacy-2026',
      submittedAt,
    });
  });

  it('요구시간보다 짧은 인정 과정 이수는 필수교육을 충족하지 않는다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae } = await ready(repo);
    const short = await svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock', externalCourseId: 'DJ-SHORT', educationYear: 2026, title: '짧은 과정', hours: 1,
    });
    await svc.recognizeCourse(admin.sessionId, 1, 'topic-privacy-2026', short.id);
    danjae.setOfficialState('user-learner-1', 'DJ-SHORT', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    const view = await svc.syncFromMock(learner.sessionId, 2, 'asg-1', short.id);
    expect(view.courseCompletionStatus).toBe('completed');
    expect(view.completionStatus).toBe('not_completed');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'verify');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'submit');
    const after = await svc.myTopics(learner.sessionId, 2);
    expect(after[0]?.certificateStatus).toBe('submitted');
    expect(after[0]?.topicSubmissionStatus).toBe('not_submitted');
    const summary = await svc.orgSummary(admin.sessionId, 1, 2026);
    expect(summary.find((r) => r.organizationId === 'org-school-a')?.completed).toBe(0);
    expect(summary.find((r) => r.organizationId === 'org-school-a')?.submitted).toBe(0);
  });

  it('요구시간 이상인 인정 과정 이수는 필수교육을 충족한다', async () => {
    const { svc, learner, danjae } = await ready(new MemoryEducationRepository(seedEducation()));
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    const view = await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    expect(view.requiredHours).toBe(2);
    expect(view.courseCompletionStatus).toBe('completed');
    expect(view.completionStatus).toBe('completed');
  });

  it('조직 집계는 주제 충족·제출과 교육연도 필터가 일치한다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin, learner, danjae, other } = await ready(repo);
    danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    await svc.transitionCertificate(learner.sessionId, 2, 'asg-1', 'register');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'verify');
    await svc.transitionCertificate(admin.sessionId, 1, 'asg-1', 'submit');
    other.setOfficialState('user-learner-1', 'OT-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 5, completionStatus: 'not_completed',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-other-privacy-2026');
    const year2026 = await svc.orgSummary(admin.sessionId, 1, 2026);
    const school = year2026.find((r) => r.organizationId === 'org-school-a');
    const mine = (await svc.myTopics(learner.sessionId, 2)).find((t) => t.topicId === 'topic-privacy-2026');
    expect(mine?.completionStatus).toBe('completed');
    expect(mine?.topicSubmissionStatus).toBe('submitted');
    expect(school?.completed).toBe(1);
    expect(school?.submitted).toBe(1);
    await svc.saveTopic(admin.sessionId, 1, {
      educationYear: 2027, title: '개인정보 보호 교육', description: '2027',
      requiredHours: 2, completionDeadline: '2027-12-31', certificateSubmissionDeadline: '2028-01-15', targets: [{ kind: 'all' }],
    });
    const year2027 = await svc.orgSummary(admin.sessionId, 1, 2027);
    expect(year2027.find((r) => r.organizationId === 'org-school-a')?.completed).toBe(0);
    expect(year2027.find((r) => r.organizationId === 'org-school-a')?.submitted).toBe(0);
    expect(year2027.find((r) => r.organizationId === 'org-school-a')?.assigned).toBe(1);
  });

  it('스키마 2 저장본은 이수·이수증을 보존한 채 주제 제출로 옮긴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-schema2-'));
    const file = join(dir, 'education.json');
    const current = seedEducation();
    const schema2 = {
      ...current,
      schemaVersion: 2,
      fulfillmentSettings: undefined,
      records: current.records.map(({ topicSubmission: _s, ...record }) => record),
      courseResults: [{
        id: 'result-user-learner-1-course-danjae-privacy-2026',
        userId: 'user-learner-1',
        courseId: 'course-danjae-privacy-2026',
        applicationStatus: 'applied',
        progressPercent: 100,
        completionStatus: 'completed',
        completedAt: '2026-05-01T00:00:00+09:00',
        certificate: {
          status: 'submitted',
          fileName: 'mock-certificate.pdf',
          registeredAt: '2026-05-02T00:00:00.000Z',
          verifiedAt: '2026-05-03T00:00:00.000Z',
          submittedAt: '2026-05-04T00:00:00.000Z',
          rejectedAt: null,
          rejectionReason: null,
          source: 'user_manual',
          checkedAt: '2026-05-04T00:00:00.000Z',
        },
        progressSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        completionSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        applicationSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        updatedAt: '2026-05-04T00:00:00.000Z',
      }],
    };
    schema2.records[0] = { ...schema2.records[0]!, courseId: 'course-other-privacy-2026' };
    writeFileSync(file, JSON.stringify(schema2));
    const repo = new JsonEducationRepository(file, () => seedEducation());
    const loaded = await repo.load();
    expect(loaded.schemaVersion).toBe(3);
    expect(loaded.fulfillmentSettings.hoursAggregation).toBe('single_recognized_course');
    expect(loaded.courseResults[0]?.certificate.status).toBe('submitted');
    expect(loaded.records[0]?.courseId).toBe('course-other-privacy-2026');
    expect(loaded.records[0]?.topicSubmission).toEqual({
      status: 'submitted',
      evidenceCourseId: 'course-danjae-privacy-2026',
      submittedAt: '2026-05-04T00:00:00.000Z',
    });
    const rewritten = JSON.parse(readFileSync(file, 'utf8')) as { schemaVersion: number };
    expect(rewritten.schemaVersion).toBe(3);
  });

  it('재실행 후 초기 모의 상태가 기존 이수 기록을 덮어쓰지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-restart-'));
    const file = join(dir, 'education.json');
    const first = adapters();
    const svc = new EducationService(new JsonEducationRepository(file, () => seedEducation()), first.map, () => new Date('2026-06-01T00:00:00+09:00'));
    const learner = await svc.login(2, 'learner1', 'mock-learner-pass');
    first.danjae.setOfficialState('user-learner-1', 'DJ-PRIV-01', 2026, {
      applicationStatus: 'applied', progressPercent: 100, completionStatus: 'completed', completedAt: '2026-05-01T00:00:00+09:00',
    });
    await svc.syncFromMock(learner.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    const restarted = adapters();
    const svc2 = new EducationService(new JsonEducationRepository(file, () => seedEducation()), restarted.map, () => new Date('2026-06-01T00:00:00+09:00'));
    const learner2 = await svc2.login(2, 'learner1', 'mock-learner-pass');
    expect((await svc2.myTopics(learner2.sessionId, 2))[0]?.completionStatus).toBe('completed');
    await svc2.syncFromMock(learner2.sessionId, 2, 'asg-1', 'course-danjae-privacy-2026');
    const after = (await svc2.myTopics(learner2.sessionId, 2))[0];
    expect(after?.completionStatus).toBe('completed');
    expect(after?.progressPercent).toBe(100);
  });

  it('동시 수정이 한쪽 변경을 잃지 않는다', async () => {
    const repo = new MemoryEducationRepository(seedEducation());
    const { svc, admin } = await ready(repo);
    await Promise.all([
      svc.saveTopic(admin.sessionId, 1, {
        id: 'topic-privacy-2026', educationYear: 2026, title: '제목 A', description: 'a', requiredHours: 2,
        completionDeadline: '2026-12-31', certificateSubmissionDeadline: '2027-01-15', targets: [{ kind: 'all' }],
      }),
      svc.registerCourse(admin.sessionId, 1, {
        institutionId: 'inst-danjae-mock', externalCourseId: 'DJ-RACE', educationYear: 2026, title: '동시', hours: 1,
      }),
    ]);
    const data = await repo.load();
    expect(data.topics[0]?.title).toBe('제목 A');
    expect(data.courses.some((c) => c.externalCourseId === 'DJ-RACE')).toBe(true);
  });

  it('저장 실패 시 기존 데이터를 유지한다', async () => {
    const inner = new MemoryEducationRepository(seedEducation());
    let fail = false;
    const repo = {
      load: () => inner.load(),
      save: async (snapshot: Parameters<MemoryEducationRepository['save']>[0]) => {
        if (fail) throw new Error('저장 실패');
        await inner.save(snapshot);
      },
    };
    const { svc, admin } = await ready(repo);
    fail = true;
    await expect(svc.saveTopic(admin.sessionId, 1, {
      id: 'topic-privacy-2026', educationYear: 2026, title: '실패 제목', description: 'x', requiredHours: 2,
      completionDeadline: '2026-12-31', certificateSubmissionDeadline: '2027-01-15', targets: [{ kind: 'all' }],
    })).rejects.toThrow('저장 실패');
    expect((await inner.load()).topics[0]?.title).toBe('개인정보 보호 교육');
  });

  it('잘못된 교육시간과 날짜와 참조를 거부한다', async () => {
    const { svc, admin } = await ready(new MemoryEducationRepository(seedEducation()));
    await expect(svc.registerCourse(admin.sessionId, 1, {
      institutionId: 'inst-danjae-mock', externalCourseId: 'DJ-BAD', educationYear: 2026, title: '음수', hours: -3,
    })).rejects.toThrow('교육시간');
    await expect(svc.saveTopic(admin.sessionId, 1, {
      educationYear: 2026, title: '잘못된 기한', description: '', requiredHours: 1,
      completionDeadline: '2026-13-40', certificateSubmissionDeadline: '2027-01-15', targets: [{ kind: 'all' }],
    })).rejects.toThrow('날짜');
    await expect(svc.saveTopic(admin.sessionId, 1, {
      educationYear: 2026, title: '없는 조직', description: '', requiredHours: 1,
      completionDeadline: '2026-12-31', certificateSubmissionDeadline: '2027-01-15', targets: [{ kind: 'organization', organizationId: 'missing' }],
    })).rejects.toThrow('배정 대상');
  });

  it('M2 예산 상한과 잠금이 M1 파일과 분리된다', async () => {
    expect(isM2LiveAllowed()).toBe(false);
    expect(M2_BUDGET_LIMITS).toEqual({ maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 });
    expect(M2_BUDGET_FILE).not.toBe(M1_BUDGET_FILE);
    const dir = mkdtempSync(join(tmpdir(), 'm2-budget-'));
    const m1 = join(dir, M1_BUDGET_FILE);
    writeFileSync(m1, JSON.stringify({ version: 1, requests: 116, catalogRequests: 0, costMicroUsd: 13514, inputTokens: 1, outputTokens: 1, unsettled: 0, reservations: {} }));
    const before = readFileSync(m1, 'utf8');
    const budget = createM2Budget(join(dir, M2_BUDGET_FILE));
    const status = await budget.status();
    expect(status.requests).toBe(0);
    expect(status.maxRequests).toBe(120);
    expect(readFileSync(m1, 'utf8')).toBe(before);
  });
});
