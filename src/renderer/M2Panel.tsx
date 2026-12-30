import { useCallback, useEffect, useState, type JSX } from 'react';
import type {
  AssignmentTarget,
  LearnerTopicView,
  MandatoryTopic,
  OrganizationUnit,
  OrgSummaryRow,
  SessionView,
  TopicCourseRecognition,
  TopicRevision,
  TrainingCourse,
  TrainingInstitution,
  UserAccount,
} from '../shared/m2Types';

interface AdminBundle {
  topics: MandatoryTopic[];
  courses: TrainingCourse[];
  organizations: OrganizationUnit[];
  users: Array<Pick<UserAccount, 'id' | 'loginId' | 'displayName' | 'role' | 'organizationId' | 'jobType'>>;
  institutions: TrainingInstitution[];
  recognitions: TopicCourseRecognition[];
  revisions: TopicRevision[];
  records: LearnerTopicView[];
}

const progressLabel = (v: number | null): string => (v === null ? '미확인' : `${v}%`);

const applicationLabel: Record<LearnerTopicView['applicationStatus'], string> = {
  not_applied: '미신청',
  pending: '신청 대기',
  applied: '신청 완료',
};

const certificateLabel: Record<LearnerTopicView['certificateStatus'], string> = {
  not_registered: '미등록',
  registered: '등록',
  verified: '검증',
  submitted: '제출',
  rejected: '반려',
};

const topicSubmissionLabel: Record<LearnerTopicView['topicSubmissionStatus'], string> = {
  not_submitted: '미제출',
  submitted: '제출 완료',
};

export function M2Panel(): JSX.Element {
  const [session, setSession] = useState<SessionView | null>(null);
  const [loginId, setLoginId] = useState('admin');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [topics, setTopics] = useState<LearnerTopicView[]>([]);
  const [summary, setSummary] = useState<OrgSummaryRow[]>([]);
  const [admin, setAdmin] = useState<AdminBundle | null>(null);
  const [support, setSupport] = useState(false);
  const [budget, setBudget] = useState('');
  const [deadline, setDeadline] = useState('2026-12-31');
  const [submitDeadline, setSubmitDeadline] = useState('2027-01-15');
  const [targetKind, setTargetKind] = useState<AssignmentTarget['kind']>('all');
  const [courseTitle, setCourseTitle] = useState('개인정보 보호 추가과정');
  const [courseExternalId, setCourseExternalId] = useState('DJ-PRIV-02');
  const [courseYear, setCourseYear] = useState('2026');
  const [newTopicTitle, setNewTopicTitle] = useState('가상 추가 필수교육');
  const [newTopicYear, setNewTopicYear] = useState('2027');
  const [summaryYear, setSummaryYear] = useState(2026);
  const [requiredHours, setRequiredHours] = useState('2');
  const [courseHours, setCourseHours] = useState('1');

  const refresh = useCallback(async () => {
    const env = await window.m2Lab.env();
    if (env.ok) {
      setBudget(`M2 예산 ${env.value.budget.requests}/${env.value.budget.maxRequests}회, $${env.value.budget.costUsd.toFixed(4)} / $${env.value.budget.maxCostUsd.toFixed(2)} · 실제 호출 ${env.value.liveAllowed ? '허용' : '잠금'}`);
    }
    const current = await window.m2Lab.session();
    const s = current.ok ? current.value : null;
    setSession(s);
    if (!s) {
      setTopics([]);
      setAdmin(null);
      setSummary([]);
      return;
    }
    if (s.role === 'central_admin') {
      const a = await window.m2Lab.admin(s.sessionId);
      if (a.ok) setAdmin(a.value);
      const o = await window.m2Lab.orgSummary(s.sessionId, summaryYear);
      if (o.ok) setSummary(o.value);
      setTopics([]);
    } else {
      const mine = await window.m2Lab.myTopics(s.sessionId);
      if (mine.ok) setTopics(mine.value);
      const ls = await window.m2Lab.learningSupport(s.sessionId);
      if (ls.ok) setSupport(ls.value);
    }
  }, [summaryYear]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    const r = await fn();
    setMessage(r.ok ? '완료' : `실패: ${r.error ?? ''}`);
    await refresh();
  };

  const targetOf = (): AssignmentTarget[] => {
    if (targetKind === 'organization') return [{ kind: 'organization', organizationId: 'org-school-a' }];
    if (targetKind === 'job') return [{ kind: 'job', jobType: 'teacher' }];
    if (targetKind === 'user') return [{ kind: 'user', userId: 'user-learner-1' }];
    return [{ kind: 'all' }];
  };

  return (
    <section className="m2-panel">
      <h2>M2-1 필수교육 관리 <small>가상 계정 · 모의 기관만 사용</small></h2>
      <p className="note">{budget || 'M2 상태 확인 중'}</p>
      <p className="note">가상 계정: admin / mock-admin-pass, learner1·learner2 / mock-learner-pass. 실제 직원 정보는 사용하지 않습니다.</p>
      {!session ? (
        <div className="buttons">
          <input aria-label="M2 로그인 아이디" value={loginId} onChange={(e) => setLoginId(e.target.value)} />
          <input aria-label="M2 비밀번호" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button onClick={() => void run(() => window.m2Lab.login(loginId, password))}>M2 로그인</button>
        </div>
      ) : (
        <p>
          {session.displayName} ({session.role === 'central_admin' ? '관리자' : '일반 사용자'}){' '}
          <button onClick={() => void run(() => window.m2Lab.logout())}>M2 로그아웃</button>
        </p>
      )}
      {message && <pre className="message">{message}</pre>}

      {session?.role === 'central_admin' && admin && (
        <>
          <h3>필수교육</h3>
          <ul>
            {admin.topics.map((t) => (
              <li key={t.id}>
                {t.educationYear} · {t.title} · 요구 {t.requiredHours}시간 · 대상 {t.targets.map((x) => x.kind).join(', ')} · 이수기한 {t.completionDeadline} · 제출기한 {t.certificateSubmissionDeadline} · 개정 {t.revision}
              </li>
            ))}
          </ul>
          <div className="buttons">
            <label>대상
              <select aria-label="배정 대상" value={targetKind} onChange={(e) => setTargetKind(e.target.value as AssignmentTarget['kind'])}>
                <option value="all">전체 직원</option>
                <option value="organization">가상초등학교</option>
                <option value="job">교원</option>
                <option value="user">learner1</option>
              </select>
            </label>
            <label>요구시간 <input aria-label="요구시간" value={requiredHours} onChange={(e) => setRequiredHours(e.target.value)} /></label>
            <label>이수기한 <input aria-label="이수기한" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label>
            <label>제출기한 <input aria-label="제출기한" value={submitDeadline} onChange={(e) => setSubmitDeadline(e.target.value)} /></label>
            <button
              onClick={() => {
                const topic = admin.topics[0];
                if (!topic || !session) return;
                void run(() => window.m2Lab.saveTopic(session.sessionId, {
                  id: topic.id,
                  educationYear: topic.educationYear,
                  title: topic.title,
                  description: topic.description,
                  requiredHours: Number(requiredHours),
                  completionDeadline: deadline,
                  certificateSubmissionDeadline: submitDeadline,
                  targets: targetOf(),
                }));
              }}
            >
              기한·시간·대상 저장
            </button>
          </div>
          <div className="buttons">
            <label>새 필수교육 <input aria-label="새 필수교육" value={newTopicTitle} onChange={(e) => setNewTopicTitle(e.target.value)} /></label>
            <label>교육연도 <input aria-label="새 필수교육 연도" value={newTopicYear} onChange={(e) => setNewTopicYear(e.target.value)} /></label>
            <button
              onClick={() => session && void run(() => window.m2Lab.saveTopic(session.sessionId, {
                educationYear: Number(newTopicYear),
                title: newTopicTitle,
                description: '가상 필수교육',
                requiredHours: 1,
                completionDeadline: deadline,
                certificateSubmissionDeadline: submitDeadline,
                targets: targetOf(),
              }))}
            >
              필수교육 등록
            </button>
          </div>
          <h3>인정 과정</h3>
          <ul>
            {admin.recognitions.map((r) => {
              const course = admin.courses.find((c) => c.id === r.courseId);
              return <li key={r.id}>{course?.title ?? r.courseId} · {course?.externalCourseId} · {course?.educationYear} · {course?.hours ?? '-'}시간</li>;
            })}
          </ul>
          <div className="buttons">
            <label>과정 ID <input aria-label="과정 ID" value={courseExternalId} onChange={(e) => setCourseExternalId(e.target.value)} /></label>
            <label>교육연도 <input aria-label="교육연도" value={courseYear} onChange={(e) => setCourseYear(e.target.value)} /></label>
            <label>과정명 <input aria-label="과정명" value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} /></label>
            <label>과정시간 <input aria-label="과정시간" value={courseHours} onChange={(e) => setCourseHours(e.target.value)} /></label>
            <button
              onClick={() => session && void run(async () => {
                const created = await window.m2Lab.registerCourse(session.sessionId, {
                  institutionId: 'inst-danjae-mock',
                  externalCourseId: courseExternalId,
                  educationYear: Number(courseYear),
                  title: courseTitle,
                  hours: Number(courseHours),
                });
                if (!created.ok) return created;
                const topic = admin.topics[0];
                if (!topic) return created;
                return window.m2Lab.recognize(session.sessionId, topic.id, created.value.id);
              })}
            >
              과정 등록·인정
            </button>
          </div>
          <h3>기관 허용 기능</h3>
          <ul>
            {admin.institutions.map((inst) => (
              <li key={inst.id}>
                {inst.name} · 실제 자동화 {inst.liveAutomationEnabled ? '활성' : '비활성'} · 신청 {inst.capabilities.apply ? '허용' : '차단'}{' '}
                <button onClick={() => session && void run(() => window.m2Lab.capability(session.sessionId, inst.id, 'apply', !inst.capabilities.apply))}>
                  신청 허용 전환
                </button>
              </li>
            ))}
          </ul>
          <h3>변경 이력</h3>
          <ul>
            {admin.revisions.length === 0 && <li>변경 이력 없음</li>}
            {admin.revisions.map((r) => (
              <li key={`${r.topicId}-${r.revision}-${r.changedAt}`}>{r.changedAt} · {r.summary} · 개정 {r.revision}</li>
            ))}
          </ul>
          <h3>개인 현황</h3>
          <table>
            <thead>
              <tr><th>배정</th><th>교육</th><th>신청</th><th>진도</th><th>이수</th><th>과정 이수증</th><th>주제 제출</th></tr>
            </thead>
            <tbody>
              {admin.records.map((row) => (
                <tr key={row.assignmentId}>
                  <td>{row.assignmentId}</td>
                  <td>{row.title}</td>
                  <td>{applicationLabel[row.applicationStatus]}</td>
                  <td>{progressLabel(row.progressPercent)}</td>
                  <td>{row.courseCompletionStatus === 'completed' ? '과정 이수' : '과정 미이수'} · {row.completionStatus === 'completed' ? '충족' : '미충족'}</td>
                  <td>{certificateLabel[row.certificateStatus]}</td>
                  <td>{topicSubmissionLabel[row.topicSubmissionStatus]}{row.submissionEvidenceCourseId ? ` · ${row.submissionEvidenceCourseId}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="buttons">
            {admin.records.filter((row) => row.courseCompletionStatus === 'completed').map((row) => (
              <span key={row.assignmentId} className="buttons">
                <button onClick={() => session && void run(() => window.m2Lab.certificate(session.sessionId, row.assignmentId, 'verify'))}>{row.assignmentId} 검증</button>
                <button onClick={() => session && void run(() => window.m2Lab.certificate(session.sessionId, row.assignmentId, 'submit'))}>{row.assignmentId} 제출</button>
                <button onClick={() => session && void run(() => window.m2Lab.certificate(session.sessionId, row.assignmentId, 'reject', '모의 반려'))}>{row.assignmentId} 반려</button>
              </span>
            ))}
          </div>
          <h3>조직별 현황</h3>
          <label>집계 연도 <input aria-label="집계 연도" value={String(summaryYear)} onChange={(e) => setSummaryYear(Number(e.target.value) || 2026)} /></label>
          <table>
            <thead>
              <tr><th>조직</th><th>배정</th><th>미신청</th><th>대기</th><th>수강 중</th><th>이수</th><th>제출</th><th>이수 초과</th><th>제출 초과</th></tr>
            </thead>
            <tbody>
              {summary.map((row) => (
                <tr key={row.organizationId}>
                  <td>{row.organizationName}</td>
                  <td>{row.assigned}</td>
                  <td>{row.notApplied}</td>
                  <td>{row.pending}</td>
                  <td>{row.inProgress}</td>
                  <td>{row.completed}</td>
                  <td>{row.submitted}</td>
                  <td>{row.completionOverdue}</td>
                  <td>{row.submissionOverdue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {session?.role === 'learner' && (
        <>
          <p>
            학습 지원: {support ? '활성화' : '비활성화'}{' '}
            <button onClick={() => void run(() => window.m2Lab.setLearningSupport(session.sessionId, !support))}>학습 지원 전환</button>
            <button onClick={() => void run(() => window.m2Lab.requestLearningSupport(session.sessionId))}>학습 지원 요청</button>
          </p>
          <table>
            <thead>
              <tr><th>교육</th><th>신청</th><th>진도</th><th>이수</th><th>과정 이수증</th><th>주제 제출</th><th>이수기한</th><th>제출기한</th><th>출처</th></tr>
            </thead>
            <tbody>
              {topics.map((t) => (
                <tr key={t.assignmentId}>
                  <td>{t.educationYear} {t.title} · 요구 {t.requiredHours}시간<br /><small>{t.institutionName ?? '과정 미선택'} {t.courseTitle ?? ''}</small></td>
                  <td>{applicationLabel[t.applicationStatus]}</td>
                  <td>{progressLabel(t.progressPercent)}</td>
                  <td>{t.courseCompletionStatus === 'completed' ? '과정 이수' : '과정 미이수'} · {t.completionStatus === 'completed' ? '충족' : '미충족'}</td>
                  <td>{certificateLabel[t.certificateStatus]}</td>
                  <td>{topicSubmissionLabel[t.topicSubmissionStatus]}{t.submittedAt ? ` · ${t.submittedAt}` : ''}</td>
                  <td>{t.completionDeadline} · {t.completionDeadlineState}</td>
                  <td>{t.certificateSubmissionDeadline} · {t.submissionDeadlineState}</td>
                  <td>{t.progressSource ? `${t.progressSource.source} · ${t.progressSource.checkedAt}` : '미확인'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {topics[0] && (
            <div className="buttons">
              <button onClick={() => void run(() => window.m2Lab.mockApply(session.sessionId, topics[0]!.assignmentId, 'course-danjae-privacy-2026'))}>모의 신청</button>
              <button onClick={() => void run(async () => {
                const set = await window.m2Lab.setMockState(session.sessionId, {
                  adapterId: 'baeumnuri-mock',
                  userId: session.userId,
                  externalCourseId: 'DJ-PRIV-01',
                  educationYear: 2026,
                  applicationStatus: 'applied',
                  progressPercent: 0,
                });
                if (!set.ok) return set;
                return window.m2Lab.sync(session.sessionId, topics[0]!.assignmentId, 'course-danjae-privacy-2026');
              })}>모의 진도 0% 반영</button>
              <button onClick={() => void run(async () => {
                const set = await window.m2Lab.setMockState(session.sessionId, {
                  adapterId: 'baeumnuri-mock',
                  userId: session.userId,
                  externalCourseId: 'DJ-PRIV-01',
                  educationYear: 2026,
                  applicationStatus: 'applied',
                  progressPercent: 100,
                  completionStatus: 'completed',
                  completedAt: new Date().toISOString(),
                });
                if (!set.ok) return set;
                return window.m2Lab.sync(session.sessionId, topics[0]!.assignmentId, 'course-danjae-privacy-2026');
              })}>모의 이수 반영</button>
              <button onClick={() => void run(() => window.m2Lab.certificate(session.sessionId, topics[0]!.assignmentId, 'register'))}>이수증 등록</button>
              <button onClick={() => void run(async () => {
                const set = await window.m2Lab.setMockState(session.sessionId, {
                  adapterId: 'generic-mock',
                  userId: session.userId,
                  externalCourseId: 'OT-PRIV-01',
                  educationYear: 2026,
                  applicationStatus: 'applied',
                  progressPercent: 10,
                  completionStatus: 'not_completed',
                });
                if (!set.ok) return set;
                return window.m2Lab.sync(session.sessionId, topics[0]!.assignmentId, 'course-other-privacy-2026');
              })}>다른 인정 과정으로 전환</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
