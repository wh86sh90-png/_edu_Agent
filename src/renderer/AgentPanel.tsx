import { useCallback, useEffect, useState, type JSX } from 'react';
import type { AgentEnv, AgentStatusView } from '../shared/agentIpc';

export function AgentPanel(): JSX.Element {
  const [env, setEnv] = useState<AgentEnv | null>(null);
  const [status, setStatus] = useState<AgentStatusView | null>(null);
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');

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
      <h2>M1 브라우저 에이전트 (모의 LMS · 모의 모델)</h2>
      <p>실제 OpenAI API 는 비용 승인 전까지 호출하지 않습니다. 아래 시나리오는 모의 모델이 도구 호출을 재생하며, 성공 여부는 LMS 재조회로 판정합니다.</p>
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
        <button onClick={() => void run(() => window.agentLab.startLive())}>실제 모델로 실행</button>
      </div>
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
    </section>
  );
}
