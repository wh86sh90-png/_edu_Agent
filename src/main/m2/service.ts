import { randomUUID } from 'node:crypto';
import { deadlineState } from './deadlines';
import type { EducationRepository } from './repository';
import type { LmsAdapter } from './adapters';
import { verifyPassword } from './passwords';
import type {
  Assignment,
  AssignmentTarget,
  BrowserLookupRecord,
  CourseResult,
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
import { assertYmd, emptyCourseResult } from './validate';

export class EducationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EducationError';
  }
}

interface Session extends SessionView {
  webContentsId: number;
}

const FEATURES: InstitutionFeature[] = [
  'searchCourses', 'getCourse', 'getEnrollment', 'apply', 'getProgress', 'getCompletion', 'getCertificate',
];

export class EducationService {
  private readonly sessions = new Map<string, Session>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly repo: EducationRepository,
    private readonly adapters: Map<string, LmsAdapter>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private stamp(): string {
    return this.now().toISOString();
  }

  /** 읽기·수정·저장을 한 줄로 처리해 동시 수정이 서로를 덮어쓰지 않게 한다. */
  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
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

  private requireYear(year: number): void {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new EducationError('교육연도가 올바르지 않습니다.');
  }

  private requireHours(hours: number, label: string): void {
    if (!Number.isFinite(hours) || hours <= 0) throw new EducationError(`${label}이 올바르지 않습니다.`);
  }

  private requireDate(value: string): void {
    try {
      assertYmd(value, '기한');
    } catch {
      throw new EducationError('기한은 존재하는 YYYY-MM-DD 날짜여야 합니다.');
    }
  }

  async login(webContentsId: number, loginId: string, password: string): Promise<SessionView> {
    return this.mutate(async () => {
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
    });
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

  requireSession(sessionId: string, webContentsId: number): SessionView {
    return this.view(this.sessionOf(sessionId, webContentsId));
  }

  async listCourses(): Promise<TrainingCourse[]> {
    return (await this.data()).courses;
  }

  async listOwnBrowserLookups(sessionId: string, webContentsId: number): Promise<BrowserLookupRecord[]> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    return (data.browserLookups ?? []).filter((row) => row.userId === session.userId);
  }

  /**
   * 일반 사용자 본인 현황만 읽는다. 표시 이름, 연락처, 다른 사용자 배정은 넣지 않는다.
   * 브라우저 조회 결과를 공식 진도나 이수로 바꾸지 않는다.
   */
  async ownLearnerEvidence(sessionId: string, webContentsId: number): Promise<{
    userId: string;
    topics: LearnerTopicView[];
    recognitions: Array<{ topicId: string; courseId: string }>;
    courses: TrainingCourse[];
    courseResults: Array<Pick<CourseResult, 'userId' | 'courseId' | 'applicationStatus' | 'progressPercent' | 'completionStatus'>>;
  }> {
    const session = this.sessionOf(sessionId, webContentsId);
    if (session.role !== 'learner') throw new EducationError('일반 사용자만 본인 필수교육 현황을 조회할 수 있습니다.');
    const data = await this.data();
    return {
      userId: session.userId,
      topics: this.topicViews(data, session.userId),
      recognitions: data.recognitions.filter((row) => row.active).map((row) => ({ topicId: row.topicId, courseId: row.courseId })),
      courses: data.courses,
      courseResults: data.courseResults
        .filter((row) => row.userId === session.userId)
        .map((row) => ({
          userId: row.userId,
          courseId: row.courseId,
          applicationStatus: row.applicationStatus,
          progressPercent: row.progressPercent,
          completionStatus: row.completionStatus,
        })),
    };
  }

  async appendBrowserLookup(
    sessionId: string,
    webContentsId: number,
    input: Omit<BrowserLookupRecord, 'id' | 'userId'>,
  ): Promise<BrowserLookupRecord> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      if (session.role !== 'learner') throw new EducationError('일반 사용자만 브라우저 조회를 기록할 수 있습니다.');
      const data = await this.data();
      const row: BrowserLookupRecord = { ...input, id: randomUUID(), userId: session.userId };
      data.browserLookups = [...(data.browserLookups ?? []), row];
      await this.repo.save(data);
      return row;
    });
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

  private checkTargets(data: EducationSnapshot, targets: AssignmentTarget[]): void {
    if (!Array.isArray(targets) || targets.length === 0) throw new EducationError('배정 대상이 필요합니다.');
    for (const target of targets) {
      if (target.kind === 'all') continue;
      if (target.kind === 'organization' && data.organizations.some((o) => o.id === target.organizationId)) continue;
      if (target.kind === 'job' && data.users.some((u) => u.jobType === target.jobType)) continue;
      if (target.kind === 'user' && data.users.some((u) => u.id === target.userId && u.role === 'learner')) continue;
      throw new EducationError('배정 대상이 올바르지 않습니다.');
    }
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
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      this.requireAdmin(session);
      this.requireYear(input.educationYear);
      this.requireHours(input.requiredHours, '필수 교육시간');
      this.requireDate(input.completionDeadline);
      this.requireDate(input.certificateSubmissionDeadline);
      if (!input.title.trim()) throw new EducationError('필수교육 제목이 필요합니다.');
      const data = await this.data();
      this.checkTargets(data, input.targets);
      const at = this.stamp();
      let topic = input.id ? data.topics.find((t) => t.id === input.id) : undefined;
      if (input.id && !topic) throw new EducationError('필수교육을 찾을 수 없습니다.');
      if (topic && topic.educationYear !== input.educationYear) {
        throw new EducationError('기존 필수교육의 교육연도는 변경할 수 없습니다. 새 교육연도 기준을 등록하세요.');
      }
      if (topic) {
        data.topicRevisions.push({
          topicId: topic.id,
          revision: topic.revision,
          changedAt: at,
          changedBy: session.userId,
          summary: '필수교육 기준 변경',
          snapshot: structuredClone(topic),
        });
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
      this.assignMatching(data, topic);
      await this.repo.save(data);
      return topic;
    });
  }

  private assignMatching(data: EducationSnapshot, topic: MandatoryTopic): void {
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
        topicSubmission: { status: 'not_submitted', evidenceCourseId: null, submittedAt: null },
        updatedAt: at,
      });
    }
  }

  async recognizeCourse(sessionId: string, webContentsId: number, topicId: string, courseId: string): Promise<void> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      this.requireAdmin(session);
      const data = await this.data();
      const topic = data.topics.find((t) => t.id === topicId);
      const course = data.courses.find((c) => c.id === courseId);
      if (!topic) throw new EducationError('필수교육을 찾을 수 없습니다.');
      if (!course) throw new EducationError('과정을 찾을 수 없습니다.');
      if (course.educationYear !== topic.educationYear) throw new EducationError('인정 과정의 교육연도가 필수교육과 다릅니다.');
      const existing = data.recognitions.find((r) => r.topicId === topicId && r.courseId === courseId);
      if (existing) existing.active = true;
      else data.recognitions.push({ id: randomUUID(), topicId, courseId, active: true, recognizedAt: this.stamp() });
      this.audit(data, session.userId, 'recognition.save', topicId, courseId);
      await this.repo.save(data);
    });
  }

  async registerCourse(
    sessionId: string,
    webContentsId: number,
    input: { institutionId: string; externalCourseId: string; educationYear: number; title: string; hours: number },
  ): Promise<TrainingCourse> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      this.requireAdmin(session);
      this.requireYear(input.educationYear);
      this.requireHours(input.hours, '과정 교육시간');
      if (!input.externalCourseId.trim() || !input.title.trim()) throw new EducationError('과정 ID와 과정명이 필요합니다.');
      const data = await this.data();
      if (!data.institutions.some((i) => i.id === input.institutionId)) throw new EducationError('기관을 찾을 수 없습니다.');
      const dup = data.courses.find(
        (c) => c.institutionId === input.institutionId && c.externalCourseId === input.externalCourseId && c.educationYear === input.educationYear,
      );
      if (dup) throw new EducationError('같은 기관의 과정 ID와 교육연도가 이미 있습니다.');
      const course: TrainingCourse = {
        id: randomUUID(),
        institutionId: input.institutionId,
        externalCourseId: input.externalCourseId.trim(),
        educationYear: input.educationYear,
        title: input.title.trim(),
        hours: input.hours,
        source: 'user_manual',
        checkedAt: this.stamp(),
      };
      data.courses.push(course);
      this.audit(data, session.userId, 'course.register', course.id, course.externalCourseId);
      await this.repo.save(data);
      return course;
    });
  }

  async setCapability(sessionId: string, webContentsId: number, institutionId: string, feature: InstitutionFeature, allowed: boolean): Promise<void> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      this.requireAdmin(session);
      if (!FEATURES.includes(feature)) throw new EducationError('알 수 없는 기관 기능입니다.');
      const data = await this.data();
      const inst = data.institutions.find((i) => i.id === institutionId);
      if (!inst) throw new EducationError('기관을 찾을 수 없습니다.');
      inst.capabilities[feature] = allowed;
      inst.liveAutomationEnabled = false;
      this.audit(data, session.userId, 'institution.capability', institutionId, `${feature}=${allowed}`);
      await this.repo.save(data);
    });
  }

  private recordFor(data: EducationSnapshot, assignmentId: string): PersonalTrainingRecord {
    const record = data.records.find((r) => r.assignmentId === assignmentId);
    if (!record) throw new EducationError('교육 현황을 찾을 수 없습니다.');
    return record;
  }

  private resultFor(data: EducationSnapshot, userId: string, courseId: string, at: string): CourseResult {
    let result = data.courseResults.find((r) => r.userId === userId && r.courseId === courseId);
    if (!result) {
      result = emptyCourseResult(userId, courseId, at);
      data.courseResults.push(result);
    }
    return result;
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

  private recognizedCourseIds(data: EducationSnapshot, topicId: string): Set<string> {
    return new Set(data.recognitions.filter((r) => r.active && r.topicId === topicId).map((r) => r.courseId));
  }

  private courseHours(data: EducationSnapshot, courseId: string): number {
    return data.courses.find((c) => c.id === courseId)?.hours ?? 0;
  }

  /**
   * 기본 규칙: 요구시간 이상인 인정 과정 하나를 공식 이수하면 충족한다.
   * 확장 지점: fulfillmentSettings.hoursAggregation을 sum_recognized_courses로 바꾸면
   * 이후 관리자 설정에서 여러 과정 시간 합산을 켤 수 있다. 현재는 합산하지 않는다.
   */
  private fulfilled(data: EducationSnapshot, userId: string, topic: MandatoryTopic): boolean {
    const recognized = this.recognizedCourseIds(data, topic.id);
    return data.courseResults.some(
      (r) =>
        r.userId === userId &&
        recognized.has(r.courseId) &&
        r.completionStatus === 'completed' &&
        this.courseHours(data, r.courseId) >= topic.requiredHours,
    );
  }

  private qualifyingCompletedAt(data: EducationSnapshot, userId: string, topic: MandatoryTopic): string | null {
    const recognized = this.recognizedCourseIds(data, topic.id);
    const matches = data.courseResults.filter(
      (r) =>
        r.userId === userId &&
        r.completionStatus === 'completed' &&
        recognized.has(r.courseId) &&
        r.completedAt &&
        this.courseHours(data, r.courseId) >= topic.requiredHours,
    );
    return matches.map((r) => r.completedAt).filter((v): v is string => Boolean(v)).sort()[0] ?? null;
  }

  private recordTopicSubmission(
    data: EducationSnapshot,
    record: PersonalTrainingRecord,
    result: CourseResult,
    topic: MandatoryTopic,
    at: string,
  ): void {
    if (record.topicSubmission.status === 'submitted') return;
    if (!this.recognizedCourseIds(data, topic.id).has(result.courseId)) return;
    if (result.completionStatus !== 'completed') return;
    if (this.courseHours(data, result.courseId) < topic.requiredHours) return;
    if (!this.fulfilled(data, record.userId, topic)) return;
    record.topicSubmission = { status: 'submitted', evidenceCourseId: result.courseId, submittedAt: at };
  }

  private topicViews(data: EducationSnapshot, userId: string | null): LearnerTopicView[] {
    const now = this.now();
    return data.assignments
      .filter((a) => a.active && (userId === null || a.userId === userId))
      .map((a) => {
        const topic = data.topics.find((t) => t.id === a.topicId);
        const record = data.records.find((r) => r.assignmentId === a.id);
        if (!topic || !record) throw new EducationError('교육 현황을 구성할 수 없습니다.');
        const selected = record.courseId
          ? data.courseResults.find((r) => r.userId === a.userId && r.courseId === record.courseId)
          : undefined;
        const course = record.courseId ? data.courses.find((c) => c.id === record.courseId) : undefined;
        const inst = course ? data.institutions.find((i) => i.id === course.institutionId) : undefined;
        const fulfilled = this.fulfilled(data, a.userId, topic);
        const completedAt = fulfilled ? this.qualifyingCompletedAt(data, a.userId, topic) : null;
        return {
          assignmentId: a.id,
          topicId: topic.id,
          educationYear: topic.educationYear,
          title: topic.title,
          requiredHours: topic.requiredHours,
          completionDeadline: topic.completionDeadline,
          certificateSubmissionDeadline: topic.certificateSubmissionDeadline,
          completionDeadlineState: deadlineState(topic.completionDeadline, now, completedAt),
          submissionDeadlineState: deadlineState(
            topic.certificateSubmissionDeadline,
            now,
            record.topicSubmission.status === 'submitted' ? record.topicSubmission.submittedAt : null,
          ),
          applicationStatus: selected?.applicationStatus ?? 'not_applied',
          progressPercent: selected ? selected.progressPercent : null,
          courseCompletionStatus: selected?.completionStatus ?? 'not_completed',
          completionStatus: fulfilled ? 'completed' : 'not_completed',
          certificateStatus: selected?.certificate.status ?? 'not_registered',
          topicSubmissionStatus: record.topicSubmission.status,
          submissionEvidenceCourseId: record.topicSubmission.evidenceCourseId,
          submittedAt: record.topicSubmission.submittedAt,
          courseTitle: course?.title ?? null,
          institutionName: inst?.name ?? null,
          progressSource: selected?.progressSource ?? null,
          completionSource: selected?.completionSource ?? null,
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

  /** 신청과 동기화가 함께 쓰는 사전 검증. 어댑터 호출 전에 끝낸다. */
  private resolveCourseAction(
    data: EducationSnapshot,
    session: Session,
    assignmentId: string,
    courseId: string,
  ): { assignment: Assignment; course: TrainingCourse; topic: MandatoryTopic; record: PersonalTrainingRecord } {
    const assignment = data.assignments.find((a) => a.id === assignmentId);
    if (!assignment) throw new EducationError('배정을 찾을 수 없습니다.');
    if (!assignment.active) throw new EducationError('비활성 배정입니다.');
    this.assertOwnerOrAdmin(session, assignment.userId);
    const topic = data.topics.find((t) => t.id === assignment.topicId);
    const course = data.courses.find((c) => c.id === courseId);
    if (!topic || !course) throw new EducationError('과정을 찾을 수 없습니다.');
    if (assignment.educationYear !== topic.educationYear || course.educationYear !== topic.educationYear) {
      throw new EducationError('과정 교육연도가 필수교육과 다릅니다.');
    }
    const recognized = data.recognitions.some((r) => r.active && r.topicId === topic.id && r.courseId === course.id);
    if (!recognized) throw new EducationError('이 필수교육에 인정되지 않은 과정입니다.');
    return { assignment, course, topic, record: this.recordFor(data, assignmentId) };
  }

  private mockAdapter(adapter: LmsAdapter): adapter is LmsAdapter & {
    hasState(userId: string, externalCourseId: string, educationYear: number): boolean;
  } {
    return typeof (adapter as { hasState?: unknown }).hasState === 'function';
  }

  async syncFromMock(sessionId: string, webContentsId: number, assignmentId: string, courseId: string): Promise<LearnerTopicView> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      const data = await this.data();
      const { assignment, course, record } = this.resolveCourseAction(data, session, assignmentId, courseId);
      const enrollmentAdapter = this.adapterFor(data, course.institutionId, 'getEnrollment').adapter;
      if (data.institutions.find((i) => i.id === course.institutionId)?.capabilities.getProgress) {
        this.adapterFor(data, course.institutionId, 'getProgress');
      }
      this.adapterFor(data, course.institutionId, 'getCompletion');

      const known = this.mockAdapter(enrollmentAdapter)
        ? enrollmentAdapter.hasState(assignment.userId, course.externalCourseId, course.educationYear)
        : true;
      const existing = data.courseResults.find((r) => r.userId === assignment.userId && r.courseId === course.id);
      if (!known && existing) {
        record.courseId = course.id;
        record.updatedAt = this.stamp();
        await this.repo.save(data);
        const view = this.topicViews(data, assignment.userId).find((v) => v.assignmentId === assignmentId);
        if (!view) throw new EducationError('교육 현황을 구성할 수 없습니다.');
        return view;
      }

      const checkedAt = this.stamp();
      const result = this.resultFor(data, assignment.userId, course.id, checkedAt);
      const enrollment = await enrollmentAdapter.getEnrollment(assignment.userId, course.externalCourseId, course.educationYear);
      result.applicationStatus = enrollment.applicationStatus;
      result.applicationSource = { source: enrollmentAdapter.source, checkedAt };

      if (data.institutions.find((i) => i.id === course.institutionId)?.capabilities.getProgress) {
        const progressAdapter = this.adapterFor(data, course.institutionId, 'getProgress').adapter;
        const progress = await progressAdapter.getProgress(assignment.userId, course.externalCourseId, course.educationYear);
        result.progressPercent = progress.progressPercent;
        result.progressSource = { source: progressAdapter.source, checkedAt };
      }

      const completionAdapter = this.adapterFor(data, course.institutionId, 'getCompletion').adapter;
      const completion = await completionAdapter.getCompletion(assignment.userId, course.externalCourseId, course.educationYear);
      result.completionStatus = completion.completionStatus;
      result.completedAt = completion.completionStatus === 'completed' ? completion.completedAt : null;
      result.completionSource = { source: completionAdapter.source, checkedAt };
      if (result.completionStatus !== 'completed' && result.certificate.status !== 'not_registered') {
        throw new EducationError('이수되지 않은 과정의 이수증 상태와 모순됩니다.');
      }
      result.updatedAt = checkedAt;
      record.courseId = course.id;
      record.updatedAt = checkedAt;
      this.audit(data, session.userId, 'record.sync', assignmentId, courseId);
      await this.repo.save(data);
      const view = this.topicViews(data, assignment.userId).find((v) => v.assignmentId === assignmentId);
      if (!view) throw new EducationError('교육 현황을 구성할 수 없습니다.');
      return view;
    });
  }

  async mockApply(sessionId: string, webContentsId: number, assignmentId: string, courseId: string): Promise<void> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      const data = await this.data();
      const { assignment, course, record } = this.resolveCourseAction(data, session, assignmentId, courseId);
      const { adapter } = this.adapterFor(data, course.institutionId, 'apply');
      const result = await adapter.apply(assignment.userId, course.externalCourseId, course.educationYear);
      const at = this.stamp();
      const courseResult = this.resultFor(data, assignment.userId, course.id, at);
      courseResult.applicationStatus = result.applicationStatus;
      courseResult.applicationSource = { source: adapter.source, checkedAt: at };
      courseResult.updatedAt = at;
      record.courseId = course.id;
      record.updatedAt = at;
      this.audit(data, session.userId, 'record.mockApply', assignmentId, courseId);
      await this.repo.save(data);
    });
  }

  async transitionCertificate(
    sessionId: string,
    webContentsId: number,
    assignmentId: string,
    action: 'register' | 'verify' | 'submit' | 'reject',
    reason?: string,
  ): Promise<void> {
    return this.mutate(async () => {
      const session = this.sessionOf(sessionId, webContentsId);
      const data = await this.data();
      const assignment = data.assignments.find((a) => a.id === assignmentId);
      if (!assignment) throw new EducationError('배정을 찾을 수 없습니다.');
      if (!assignment.active) throw new EducationError('비활성 배정입니다.');
      if (action === 'verify' || action === 'reject' || action === 'submit') this.requireAdmin(session);
      else this.assertOwnerOrAdmin(session, assignment.userId);
      if (!['register', 'verify', 'submit', 'reject'].includes(action)) throw new EducationError('알 수 없는 이수증 처리입니다.');
      const record = this.recordFor(data, assignmentId);
      if (!record.courseId) throw new EducationError('선택된 과정이 없습니다.');
      const result = data.courseResults.find((r) => r.userId === assignment.userId && r.courseId === record.courseId);
      if (!result || result.completionStatus !== 'completed') throw new EducationError('공식 이수 기록 전에는 이수증을 처리할 수 없습니다.');
      const at = this.stamp();
      const cert = result.certificate;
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
        const topic = data.topics.find((t) => t.id === assignment.topicId);
        if (!topic) throw new EducationError('필수교육을 찾을 수 없습니다.');
        this.recordTopicSubmission(data, record, result, topic, at);
      } else {
        if (cert.status === 'not_registered' || cert.status === 'submitted') throw new EducationError('반려할 수 있는 상태가 아닙니다.');
        cert.status = 'rejected';
        cert.rejectedAt = at;
        cert.rejectionReason = reason?.trim() || '모의 반려';
        cert.checkedAt = at;
      }
      result.updatedAt = at;
      record.updatedAt = at;
      this.audit(data, session.userId, `certificate.${action}`, assignmentId, cert.status);
      await this.repo.save(data);
    });
  }

  async setLearningSupport(sessionId: string, webContentsId: number, enabled: boolean): Promise<boolean> {
    return this.mutate(async () => {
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
    });
  }

  async learningSupport(sessionId: string, webContentsId: number): Promise<boolean> {
    const session = this.sessionOf(sessionId, webContentsId);
    const data = await this.data();
    return data.learningSupport.find((p) => p.userId === session.userId)?.enabled ?? false;
  }

  async requestLearningSupport(sessionId: string, webContentsId: number): Promise<never> {
    const enabled = await this.learningSupport(sessionId, webContentsId);
    if (!enabled) throw new EducationError('학습 지원이 비활성화되어 있습니다.');
    throw new EducationError('M2-1에서는 학습 지원 모델 호출을 실행하지 않습니다.');
  }

  async orgSummary(sessionId: string, webContentsId: number, educationYear: number): Promise<OrgSummaryRow[]> {
    const session = this.sessionOf(sessionId, webContentsId);
    this.requireAdmin(session);
    this.requireYear(educationYear);
    const data = await this.data();
    const now = this.now();
    return data.organizations.map((org) => {
      const users = new Set(data.users.filter((u) => u.organizationId === org.id).map((u) => u.id));
      const activeAssignments = new Set(
        data.assignments.filter((a) => a.active && a.educationYear === educationYear).map((a) => a.id),
      );
      const records = data.records.filter((r) => users.has(r.userId) && activeAssignments.has(r.assignmentId));
      const row: OrgSummaryRow = {
        educationYear,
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
        const selected = record.courseId
          ? data.courseResults.find((r) => r.userId === record.userId && r.courseId === record.courseId)
          : undefined;
        const application = selected?.applicationStatus ?? 'not_applied';
        const fulfilled = topic ? this.fulfilled(data, record.userId, topic) : false;
        const submitted = record.topicSubmission.status === 'submitted';
        if (application === 'not_applied') row.notApplied += 1;
        if (application === 'pending') row.pending += 1;
        if (application === 'applied' && !fulfilled) row.inProgress += 1;
        if (fulfilled) row.completed += 1;
        if (submitted) row.submitted += 1;
        if (topic && !fulfilled && deadlineState(topic.completionDeadline, now, null) === 'overdue') row.completionOverdue += 1;
        if (
          topic &&
          !submitted &&
          deadlineState(topic.certificateSubmissionDeadline, now, null) === 'overdue'
        ) {
          row.submissionOverdue += 1;
        }
      }
      return row;
    });
  }
}
