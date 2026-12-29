import { randomUUID } from 'node:crypto';
import { deadlineState } from './deadlines';
import type { EducationRepository } from './repository';
import type { LmsAdapter } from './adapters';
import { verifyPassword } from './passwords';
import type {
  AssignmentTarget,
  EducationSnapshot,
  InstitutionFeature,
  LearnerTopicView,
  MandatoryTopic,
  OrgSummaryRow,
  PersonalTrainingRecord,
  SessionView,
  TrainingCourse,
  UserAccount,
} from '../../shared/m2Types';
import { emptyCertificate } from './validate';

export class EducationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EducationError';
  }
}

interface Session extends SessionView {
  webContentsId: number;
}

export class EducationService {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly repo: EducationRepository,
    private readonly adapters: Map<string, LmsAdapter>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private stamp(): string {
    return this.now().toISOString();
  }

  private async data(): Promise<EducationSnapshot> {
    return this.repo.load();
  }

  private sessionOf(sessionId: string, webContentsId: number): Session {
    const s = this.sessions.get(sessionId);
    if (!s || s.webContentsId !== webContentsId) throw new EducationError('로그인이 필요합니다.');
    return s;
  }

  private requireAdmin(session: Session): void {
    if (session.role !== 'central_admin') throw new EducationError('관리자만 수행할 수 있습니다.');
  }

  private audit(data: EducationSnapshot, actorId: string, action: string, target: string, detail: string): void {
    data.audit.push({ id: randomUUID(), at: this.stamp(), actorId, action, target, detail });
  }

  async login(webContentsId: number, loginId: string, password: string): Promise<SessionView> {
    const data = await this.data();
    const user = data.users.find((u) => u.loginId === loginId && u.active);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      throw new EducationError('로그인 정보가 올바르지 않습니다.');
    }
    for (const [id, s] of this.sessions) {
      if (s.webContentsId === webContentsId) this.sessions.delete(id);
    }
    const session: Session = {
      sessionId: randomUUID(),
      webContentsId,
      userId: user.id,
      loginId: user.loginId,
      displayName: user.displayName,
      role: user.role,
      organizationId: user.organizationId,
      jobType: user.jobType,
    };
    this.sessions.set(session.sessionId, session);
    return this.view(session);
  }

  logout(webContentsId: number): void {
    for (const [id, s] of this.sessions) {
      if (s.webContentsId === webContentsId) this.sessions.delete(id);
    }
  }

  current(webContentsId: number): SessionView | null {
    for (const s of this.sessions.values()) {
      if (s.webContentsId === webContentsId) return this.view(s);
    }
    return null;
  }

  private view(session: Session): SessionView {
    const { webContentsId: _id, ...view } = session;
    return view;
  }

  private matches(user: UserAccount, targets: AssignmentTarget[]): boolean {
    return targets.some((t) => {
      if (t.kind === 'all') return true;
      if (t.kind === 'organization') return user.organizationId === t.organizationId;
      if (t.kind === 'job') return user.jobType === t.jobType;
      return user.id === t.userId;
    });
  }

  async listAdmin(sessionId: string, webContentsId: number): Promise<{
    topics: MandatoryTopic[];
    courses: TrainingCourse[];
    organizations: EducationSnapshot['organizations'];
    users: Array<Pick<UserAccount, 'id' | 'loginId' | 'displayName' | 'role' | 'organizationId' | 'jobType'>>;
    institutions: EducationSnapshot['institutions'];
    recognitions: EducationSnapshot['recognitions'];
    revisions: EducationSnapshot['topicRevisions'];
    records: LearnerTopicView[];
  }> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    const data = await this.data();
    return {
      topics: data.topics,
      courses: data.courses,
      organizations: data.organizations,
      users: data.users.map(({ id, loginId, displayName, role, organizationId, jobType }) => ({
        id, loginId, displayName, role, organizationId, jobType,
      })),
      institutions: data.institutions,
      recognitions: data.recognitions,
      revisions: data.topicRevisions,
      records: this.topicViews(data, null),
    };
  }

  async saveTopic(
    sessionId: string,
    webContentsId: number,
    input: {
      id?: string;
      educationYear: number;
      title: string;
      description: string;
      requiredHours: number;
      completionDeadline: string;
      certificateSubmissionDeadline: string;
      targets: AssignmentTarget[];
    },
  ): Promise<MandatoryTopic> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    deadlineState(input.completionDeadline, this.now(), null);
    deadlineState(input.certificateSubmissionDeadline, this.now(), null);
    if (!Number.isInteger(input.educationYear) || input.educationYear < 2000) throw new EducationError('교육연도가 올바르지 않습니다.');
    if (!input.title.trim()) throw new EducationError('필수교육 제목이 필요합니다.');
    const data = await this.data();
    const at = this.stamp();
    let topic = input.id ? data.topics.find((t) => t.id === input.id) : undefined;
    if (input.id && !topic) throw new EducationError('필수교육을 찾을 수 없습니다.');
    if (topic) {
      data.topicRevisions.push({
        topicId: topic.id,
        revision: topic.revision,
        changedAt: at,
        changedBy: session.userId,
        summary: '필수교육 기준 변경',
        snapshot: structuredClone(topic),
      });
      topic.educationYear = input.educationYear;
      topic.title = input.title.trim();
      topic.description = input.description;
      topic.requiredHours = input.requiredHours;
      topic.completionDeadline = input.completionDeadline;
      topic.certificateSubmissionDeadline = input.certificateSubmissionDeadline;
      topic.targets = input.targets;
      topic.revision += 1;
      topic.updatedAt = at;
    } else {
      topic = {
        id: randomUUID(),
        educationYear: input.educationYear,
        title: input.title.trim(),
        description: input.description,
        requiredHours: input.requiredHours,
        completionDeadline: input.completionDeadline,
        certificateSubmissionDeadline: input.certificateSubmissionDeadline,
        targets: input.targets,
        active: true,
        revision: 1,
        createdAt: at,
        updatedAt: at,
      };
      data.topics.push(topic);
    }
    this.audit(data, session.userId, 'topic.save', topic.id, `revision ${topic.revision}`);
    await this.assignMatching(data, topic);
    await this.repo.save(data);
    return topic;
  }

  private async assignMatching(data: EducationSnapshot, topic: MandatoryTopic): Promise<void> {
    const at = this.stamp();
    for (const assignment of data.assignments.filter((a) => a.topicId === topic.id && a.active)) {
      const user = data.users.find((u) => u.id === assignment.userId);
      if (!user || !this.matches(user, topic.targets)) assignment.active = false;
    }
    for (const user of data.users.filter((u) => u.role === 'learner' && u.active)) {
      if (!this.matches(user, topic.targets)) continue;
      const existing = data.assignments.find((a) => a.topicId === topic.id && a.userId === user.id);
      if (existing) {
        existing.active = true;
        existing.educationYear = topic.educationYear;
        continue;
      }
      const assignmentId = randomUUID();
      data.assignments.push({
        id: assignmentId,
        topicId: topic.id,
        educationYear: topic.educationYear,
        userId: user.id,
        assignedAt: at,
        active: true,
      });
      data.records.push({
        id: randomUUID(),
        assignmentId,
        userId: user.id,
        topicId: topic.id,
        courseId: null,
        applicationStatus: 'not_applied',
        progressPercent: null,
        completionStatus: 'not_completed',
        completedAt: null,
        certificate: emptyCertificate(),
        progressSource: null,
        completionSource: null,
        applicationSource: null,
        updatedAt: at,
      });
    }
  }

  async recognizeCourse(sessionId: string, webContentsId: number, topicId: string, courseId: string): Promise<void> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    const data = await this.data();
    if (!data.topics.some((t) => t.id === topicId)) throw new EducationError('필수교육을 찾을 수 없습니다.');
    if (!data.courses.some((c) => c.id === courseId)) throw new EducationError('과정을 찾을 수 없습니다.');
    const existing = data.recognitions.find((r) => r.topicId === topicId && r.courseId === courseId);
    if (existing) existing.active = true;
    else data.recognitions.push({ id: randomUUID(), topicId, courseId, active: true, recognizedAt: this.stamp() });
    this.audit(data, session.userId, 'recognition.save', topicId, courseId);
    await this.repo.save(data);
  }

  async registerCourse(
    sessionId: string,
    webContentsId: number,
    input: { institutionId: string; externalCourseId: string; educationYear: number; title: string; hours: number },
  ): Promise<TrainingCourse> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    const data = await this.data();
    if (!data.institutions.some((i) => i.id === input.institutionId)) throw new EducationError('기관을 찾을 수 없습니다.');
    const dup = data.courses.find(
      (c) => c.institutionId === input.institutionId && c.externalCourseId === input.externalCourseId && c.educationYear === input.educationYear,
    );
    if (dup) throw new EducationError('같은 기관의 과정 ID와 교육연도가 이미 있습니다.');
    const course: TrainingCourse = {
      id: randomUUID(),
      institutionId: input.institutionId,
      externalCourseId: input.externalCourseId,
      educationYear: input.educationYear,
      title: input.title,
      hours: input.hours,
      source: 'user_manual',
      checkedAt: this.stamp(),
    };
    data.courses.push(course);
    this.audit(data, session.userId, 'course.register', course.id, course.externalCourseId);
    await this.repo.save(data);
    return course;
  }

  async setCapability(sessionId: string, webContentsId: number, institutionId: string, feature: InstitutionFeature, allowed: boolean): Promise<void> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    const data = await this.data();
    const inst = data.institutions.find((i) => i.id === institutionId);
    if (!inst) throw new EducationError('기관을 찾을 수 없습니다.');
    inst.capabilities[feature] = allowed;
    inst.liveAutomationEnabled = false;
    this.audit(data, session.userId, 'institution.capability', institutionId, `${feature}=${allowed}`);
    await this.repo.save(data);
  }

  private recordFor(data: EducationSnapshot, assignmentId: string): PersonalTrainingRecord {
    const record = data.records.find((r) => r.assignmentId === assignmentId);
    if (!record) throw new EducationError('교육 현황을 찾을 수 없습니다.');
    return record;
  }

  private assertOwnerOrAdmin(session: Session, userId: string): void {
    if (session.role === 'central_admin') return;
    if (session.userId !== userId) throw new EducationError('다른 사용자의 교육 현황을 수정할 수 없습니다.');
  }

  async myTopics(sessionId: string, webContentsId: number): Promise<LearnerTopicView[]> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    return this.topicViews(data, session.role === 'central_admin' ? null : session.userId);
  }

  async topicsForUser(sessionId: string, webContentsId: number, userId: string): Promise<LearnerTopicView[]> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.assertOwnerOrAdmin(session, userId);
    return this.topicViews(await this.data(), userId);
  }

  private topicViews(data: EducationSnapshot, userId: string | null): LearnerTopicView[] {
    const now = this.now();
    return data.assignments
      .filter((a) => a.active && (userId === null || a.userId === userId))
      .map((a) => {
        const topic = data.topics.find((t) => t.id === a.topicId);
        const record = data.records.find((r) => r.assignmentId === a.id);
        if (!topic || !record) throw new EducationError('교육 현황을 구성할 수 없습니다.');
        const course = record.courseId ? data.courses.find((c) => c.id === record.courseId) : undefined;
        const inst = course ? data.institutions.find((i) => i.id === course.institutionId) : undefined;
        return {
          assignmentId: a.id,
          topicId: topic.id,
          educationYear: topic.educationYear,
          title: topic.title,
          requiredHours: topic.requiredHours,
          completionDeadline: topic.completionDeadline,
          certificateSubmissionDeadline: topic.certificateSubmissionDeadline,
          completionDeadlineState: deadlineState(topic.completionDeadline, now, record.completedAt),
          submissionDeadlineState: deadlineState(
            topic.certificateSubmissionDeadline,
            now,
            record.certificate.status === 'submitted' ? record.certificate.submittedAt : null,
          ),
          applicationStatus: record.applicationStatus,
          progressPercent: record.progressPercent,
          completionStatus: record.completionStatus,
          certificateStatus: record.certificate.status,
          courseTitle: course?.title ?? null,
          institutionName: inst?.name ?? null,
          progressSource: record.progressSource,
          completionSource: record.completionSource,
        };
      });
  }

  private adapterFor(data: EducationSnapshot, institutionId: string, feature: InstitutionFeature): { adapter: LmsAdapter; institutionId: string } {
    const inst = data.institutions.find((i) => i.id === institutionId);
    if (!inst || !inst.enabled) throw new EducationError('기관을 사용할 수 없습니다.');
    if (inst.liveAutomationEnabled) throw new EducationError('실제 기관 자동화는 비활성화되어 있습니다.');
    if (!inst.capabilities[feature]) throw new EducationError('이 기관에서 허용되지 않은 기능입니다.');
    const adapter = this.adapters.get(inst.adapterId);
    if (!adapter) throw new EducationError('모의 어댑터만 사용할 수 있습니다.');
    return { adapter, institutionId };
  }

  async syncFromMock(sessionId: string, webContentsId: number, assignmentId: string, courseId: string): Promise<LearnerTopicView> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    const assignment = data.assignments.find((a) => a.id === assignmentId && a.active);
    if (!assignment) throw new EducationError('배정을 찾을 수 없습니다.');
    this.assertOwnerOrAdmin(session, assignment.userId);
    const recognized = data.recognitions.some((r) => r.active && r.topicId === assignment.topicId && r.courseId === courseId);
    if (!recognized) throw new EducationError('이 필수교육에 인정되지 않은 과정입니다.');
    const course = data.courses.find((c) => c.id === courseId);
    if (!course) throw new EducationError('과정을 찾을 수 없습니다.');
    const record = this.recordFor(data, assignmentId);
    const checkedAt = this.stamp();

    const enrollmentAdapter = this.adapterFor(data, course.institutionId, 'getEnrollment').adapter;
    const enrollment = await enrollmentAdapter.getEnrollment(assignment.userId, course.externalCourseId, course.educationYear);
    record.courseId = course.id;
    record.applicationStatus = enrollment.applicationStatus;
    record.applicationSource = { source: enrollmentAdapter.source, checkedAt };

    if (data.institutions.find((i) => i.id === course.institutionId)?.capabilities.getProgress) {
      const progressAdapter = this.adapterFor(data, course.institutionId, 'getProgress').adapter;
      const progress = await progressAdapter.getProgress(assignment.userId, course.externalCourseId, course.educationYear);
      record.progressPercent = progress.progressPercent;
      record.progressSource = { source: progressAdapter.source, checkedAt };
    }

    const completionAdapter = this.adapterFor(data, course.institutionId, 'getCompletion').adapter;
    const completion = await completionAdapter.getCompletion(assignment.userId, course.externalCourseId, course.educationYear);
    // 진도율이 높아도 공식 이수 상태가 아니면 이수로 기록하지 않는다.
    record.completionStatus = completion.completionStatus;
    record.completedAt = completion.completionStatus === 'completed' ? completion.completedAt : null;
    record.completionSource = { source: completionAdapter.source, checkedAt };
    record.updatedAt = checkedAt;
    this.audit(data, session.userId, 'record.sync', assignmentId, courseId);
    await this.repo.save(data);
    const view = this.topicViews(data, assignment.userId).find((v) => v.assignmentId === assignmentId);
    if (!view) throw new EducationError('교육 현황을 구성할 수 없습니다.');
    return view;
  }

  async mockApply(sessionId: string, webContentsId: number, assignmentId: string, courseId: string): Promise<void> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    const assignment = data.assignments.find((a) => a.id === assignmentId);
    if (!assignment) throw new EducationError('배정을 찾을 수 없습니다.');
    this.assertOwnerOrAdmin(session, assignment.userId);
    const course = data.courses.find((c) => c.id === courseId);
    if (!course) throw new EducationError('과정을 찾을 수 없습니다.');
    const { adapter } = this.adapterFor(data, course.institutionId, 'apply');
    const result = await adapter.apply(assignment.userId, course.externalCourseId, course.educationYear);
    const record = this.recordFor(data, assignmentId);
    record.courseId = course.id;
    record.applicationStatus = result.applicationStatus;
    record.applicationSource = { source: adapter.source, checkedAt: this.stamp() };
    record.updatedAt = this.stamp();
    this.audit(data, session.userId, 'record.mockApply', assignmentId, courseId);
    await this.repo.save(data);
  }

  async transitionCertificate(
    sessionId: string,
    webContentsId: number,
    assignmentId: string,
    action: 'register' | 'verify' | 'submit' | 'reject',
    reason?: string,
  ): Promise<void> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    const assignment = data.assignments.find((a) => a.id === assignmentId);
    if (!assignment) throw new EducationError('배정을 찾을 수 없습니다.');
    if (action === 'verify' || action === 'reject' || action === 'submit') this.requireAdmin(session);
    else this.assertOwnerOrAdmin(session, assignment.userId);
    const record = this.recordFor(data, assignmentId);
    if (record.completionStatus !== 'completed') throw new EducationError('공식 이수 기록 전에는 이수증을 처리할 수 없습니다.');
    const at = this.stamp();
    const cert = record.certificate;
    if (action === 'register') {
      if (cert.status !== 'not_registered' && cert.status !== 'rejected') throw new EducationError('이수증을 등록할 수 있는 상태가 아닙니다.');
      cert.status = 'registered';
      cert.fileName = 'mock-certificate.pdf';
      cert.registeredAt = at;
      cert.source = 'user_manual';
      cert.checkedAt = at;
    } else if (action === 'verify') {
      if (cert.status !== 'registered') throw new EducationError('등록된 이수증만 검증할 수 있습니다.');
      cert.status = 'verified';
      cert.verifiedAt = at;
      cert.checkedAt = at;
    } else if (action === 'submit') {
      if (cert.status !== 'verified') throw new EducationError('검증된 이수증만 제출할 수 있습니다.');
      cert.status = 'submitted';
      cert.submittedAt = at;
      cert.checkedAt = at;
    } else {
      if (cert.status === 'not_registered' || cert.status === 'submitted') throw new EducationError('반려할 수 있는 상태가 아닙니다.');
      cert.status = 'rejected';
      cert.rejectedAt = at;
      cert.rejectionReason = reason?.trim() || '모의 반려';
      cert.checkedAt = at;
    }
    record.updatedAt = at;
    this.audit(data, session.userId, `certificate.${action}`, assignmentId, cert.status);
    await this.repo.save(data);
  }

  async setLearningSupport(sessionId: string, webContentsId: number, enabled: boolean): Promise<boolean> {
    const session = this.sessionOf(sessionId, webContentsId);
    if (session.role !== 'learner') throw new EducationError('학습 지원 설정은 일반 사용자만 변경할 수 있습니다.');
    const data = await this.data();
    const at = this.stamp();
    const pref = data.learningSupport.find((p) => p.userId === session.userId);
    if (pref) {
      pref.enabled = enabled;
      pref.updatedAt = at;
    } else {
      data.learningSupport.push({ userId: session.userId, enabled, updatedAt: at });
    }
    this.audit(data, session.userId, 'learningSupport.set', session.userId, String(enabled));
    await this.repo.save(data);
    return enabled;
  }

  async learningSupport(sessionId: string, webContentsId: number): Promise<boolean> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    return data.learningSupport.find((p) => p.userId === session.userId)?.enabled ?? false;
  }

  /** 학습 지원이 꺼져 있으면 호출을 차단한다. M2-1에서는 모델 호출을 하지 않는다. */
  async requestLearningSupport(sessionId: string, webContentsId: number): Promise<never> {
    const enabled = await this.learningSupport(sessionId, webContentsId);
    if (!enabled) throw new EducationError('학습 지원이 비활성화되어 있습니다.');
    throw new EducationError('M2-1에서는 학습 지원 모델 호출을 실행하지 않습니다.');
  }

  async orgSummary(sessionId: string, webContentsId: number): Promise<OrgSummaryRow[]> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    const data = await this.data();
    const now = this.now();
    return data.organizations.map((org) => {
      const users = new Set(data.users.filter((u) => u.organizationId === org.id).map((u) => u.id));
      const activeAssignments = new Set(data.assignments.filter((a) => a.active).map((a) => a.id));
      const records = data.records.filter((r) => users.has(r.userId) && activeAssignments.has(r.assignmentId));
      const row: OrgSummaryRow = {
        organizationId: org.id,
        organizationName: org.name,
        assigned: records.length,
        notApplied: 0,
        pending: 0,
        inProgress: 0,
        completed: 0,
        submitted: 0,
        completionOverdue: 0,
        submissionOverdue: 0,
      };
      for (const record of records) {
        const topic = data.topics.find((t) => t.id === record.topicId);
        if (record.applicationStatus === 'not_applied') row.notApplied += 1;
        if (record.applicationStatus === 'pending') row.pending += 1;
        if (record.applicationStatus === 'applied' && record.completionStatus !== 'completed') row.inProgress += 1;
        if (record.completionStatus === 'completed') row.completed += 1;
        if (record.certificate.status === 'submitted') row.submitted += 1;
        if (topic && record.completionStatus !== 'completed' && deadlineState(topic.completionDeadline, now, null) === 'overdue') {
          row.completionOverdue += 1;
        }
        if (
          topic &&
          record.certificate.status !== 'submitted' &&
          deadlineState(topic.certificateSubmissionDeadline, now, null) === 'overdue'
        ) {
          row.submissionOverdue += 1;
        }
      }
      return row;
    });
  }
}
