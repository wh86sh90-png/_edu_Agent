import { useCallback, useEffect, useState, type JSX } from 'react';
import type { AgentEnv, AgentStatusView } from '../shared/agentIpc';

export function AgentPanel(): JSX.Element {
  const [env, setEnv] = useState<AgentEnv | null>(null);
  const [status, setStatus] = useState<AgentStatusView | null>(null);
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [liveRequest, setLiveRequest] = useState('');
  const [courseId, setCourseId] = useState('C-101');
  const [courseTitle, setCourseTitle] = useState('개인정보 보호 교육');
  const [goalKind, setGoalKind] = useState('enroll');

  const refresh = useCallback(async () => {
    const e = await window.agentLab.env();
    if (e.ok) setEnv(e.value);
    const s = await window.agentLab.status();
    if (s.ok) setStatus(s.value);
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 700);
    return () => clearInterval(t);
  }, [refresh]);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    const r = await fn();
    setMessage(r.ok ? '' : (r.error ?? '실패'));
    setUserId('');
    setPassword('');
    await refresh();
  };

  const pending = status?.pendingApproval;
  return (
    <section className="agent-panel">
      <h2>M1 브라우저 에이전트 (모의 LMS)</h2>
      <p>모의 시험은 정해진 도구 순서를 재생합니다. 실제 모델 실행은 화면을 보고 도구를 고르며, 비용 승인 전에는 호출하지 않습니다. 성공 여부는 LMS 재조회로 판정합니다. 이수증 내용 OCR 은 M4 범위입니다.</p>
      <p>모의 LMS: {env?.lmsOrigin || '시작 중'} · 가상 계정 저장: {env?.credentialsSaved ? '됨' : '안 됨'} · 브라우저: {status?.browser ?? '-'}</p>
      <p className="banner locked">{env?.liveModelReason}</p>
      <div className="buttons">
        <label>
          가상 아이디 <input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" />
        </label>
        <label>
          가상 비밀번호 <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
        </label>
        <button onClick={() => void run(() => window.agentLab.saveCredentials(userId, password))}>자격증명 저장</button>
      </div>
      <div className="buttons">
        {(env?.scenarios ?? []).map((s) => (
          <button key={s.id} onClick={() => void run(() => window.agentLab.startMock(s.id))}>
            시나리오 {s.id} {s.title}
          </button>
        ))}
      </div>
      <div className="buttons">
        <label>
          실제 모델 요청 <input value={liveRequest} onChange={(e) => setLiveRequest(e.target.value)} />
        </label>
        <label>
          목표
          <select value={goalKind} onChange={(e) => setGoalKind(e.target.value)}>
            <option value="enroll">수강 신청</option>
            <option value="progress">진도율</option>
            <option value="certificate">이수증</option>
          </select>
        </label>
        <label>
          과정 ID <input value={courseId} onChange={(e) => setCourseId(e.target.value)} />
        </label>
        <label>
          과정명 <input value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} />
        </label>
        <button disabled={!env?.liveModelAllowed} onClick={() => void run(() => window.agentLab.startLive(liveRequest, { kind: goalKind, courseId, courseTitle }))}>
          실제 모델로 실행
        </button>
      </div>
      {(status?.recovering ?? []).length > 0 && (
        <div>
          <p>복구 대기 작업 (자동 재개하지 않음)</p>
          <ul>
            {status!.recovering.map((t) => (
              <li key={t.id}>
                {t.request} — {t.note ?? t.status}{' '}
                <button onClick={() => void run(() => window.agentLab.resumeRecovered(t.id))}>LMS 확인 후 재개</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="buttons">
        <button onClick={() => void run(() => window.agentLab.pause())}>일시정지</button>
        <button onClick={() => void run(() => window.agentLab.resume())}>재개</button>
        <button onClick={() => void run(() => window.agentLab.stop())}>중단</button>
        <button onClick={() => void run(() => window.agentLab.takeOver())}>제어권 인수</button>
        <button onClick={() => void run(() => window.agentLab.release())}>제어권 반환</button>
      </div>
      {pending && (
        <p className="banner locked">
          승인 요청: {pending.subject.action} / 대상 {pending.subject.target}
          <button onClick={() => void run(() => window.agentLab.decide(pending.id, true))}>승인</button>
          <button onClick={() => void run(() => window.agentLab.decide(pending.id, false))}>거부</button>
        </p>
      )}
      <p>
        작업 상태: {status?.task?.status ?? '없음'} {status?.task?.note ?? ''}
      </p>
      <p>판정: {status?.task?.verdict ? `${status.task.verdict.ok ? '확인' : '미확인'} — ${status.task.verdict.evidence}` : '-'}</p>
      <ul>
        {(status?.downloads ?? []).map((d) => (
          <li key={d.fileName}>
            {d.fileName} ({d.bytes}바이트, PDF={String(d.isPdf)})
          </li>
        ))}
      </ul>
      <ol>
        {(status?.events ?? []).slice(-12).map((e) => (
          <li key={`${e.at}-${e.summary}`}>{e.summary}</li>
        ))}
      </ol>
      {message && <p className="message">{message}</p>}
      <p>
        상한: 모델 {env?.limits.maxModelCalls}회, 도구 {env?.limits.maxToolCalls}회, 작업 {env ? Math.round(env.limits.taskTimeoutMs / 1000) : '-'}초, 도구 실행{' '}
        {env ? Math.round(env.limits.toolTimeoutMs / 1000) : '-'}초
      </p>
      <p className="api-budget">
        누적 API 호출 {status?.apiUsage.requests ?? 0} / {status?.apiUsage.maxRequests ?? 120}회 · 실제 토큰 입력 {status?.apiUsage.inputTokens ?? 0} / 출력{' '}
        {status?.apiUsage.outputTokens ?? 0} · 예상 비용 ${(status?.apiUsage.costUsd ?? 0).toFixed(4)} / 상한 ${(status?.apiUsage.maxCostUsd ?? 0.2).toFixed(2)}
        {status?.apiUsage.readable === false ? ' · 사용량 기록을 읽지 못했습니다' : ''}
      </p>
    </section>
  );
}
