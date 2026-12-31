import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import type { EducationAgentAnswer } from '../shared/m2AgentIpc';
import type { BrowserAppStatus, BrowserInstitutionChoice, BrowserLookupView } from '../shared/m2BrowserIpc';
import type { SessionView } from '../shared/m2Types';

const loginLabel: Record<BrowserAppStatus['loginState'], string> = {
  none: '브라우저 없음',
  logged_out: '로그인 필요',
  logged_in: '로그인됨',
  expired: '로그인 만료',
  auth_required: '추가 인증 필요',
};

const controlLabel: Record<BrowserAppStatus['control'], string> = {
  none: '없음',
  closed: '종료',
  agent: '에이전트 제어',
  user: '사용자 제어',
  paused: '일시정지',
  stopped: '중지',
};

const kindLabel: Record<BrowserLookupView['kind'], string> = {
  login: '로그인 확인',
  search: '과정 검색',
  my_room: '나의 학습방',
};

function when(iso: string | null): string {
  if (!iso) return '없음';
  return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
}

export function M2BrowserPanel(): JSX.Element {
  const [session, setSession] = useState<SessionView | null>(null);
  const [mockLogin, setMockLogin] = useState(false);
  const [institutions, setInstitutions] = useState<BrowserInstitutionChoice[]>([]);
  const [institutionId, setInstitutionId] = useState('inst-danjae-mock');
  const [status, setStatus] = useState<BrowserAppStatus | null>(null);
  const [lookups, setLookups] = useState<BrowserLookupView[]>([]);
  const [query, setQuery] = useState('개인정보');
  const [nlRequest, setNlRequest] = useState('내 필수교육 어디까지 했나');
  const [agentAnswer, setAgentAnswer] = useState<EducationAgentAnswer | null>(null);
  const [message, setMessage] = useState('');
  const sessionIdRef = useRef<string | null>(null);
  const viewEpochRef = useRef(0);

  const bumpView = (): number => {
    viewEpochRef.current += 1;
    setAgentAnswer(null);
    return viewEpochRef.current;
  };

  const refresh = useCallback(async () => {
    const env = await window.m2Lab.env();
    setMockLogin(Boolean(env.ok && env.value.browserMockLogin));
    const current = await window.m2Lab.session();
    const s = current.ok ? current.value : null;
    const nextSessionId = s?.sessionId ?? null;
    if (sessionIdRef.current !== nextSessionId) {
      sessionIdRef.current = nextSessionId;
      viewEpochRef.current += 1;
      setStatus(null);
      setLookups([]);
      setAgentAnswer(null);
      setMessage('');
    }
    setSession(s);
    if (!s || s.role !== 'learner') {
      setInstitutions([]);
      setStatus(null);
      setLookups([]);
      setAgentAnswer(null);
      return;
    }
    const list = await window.m2Browser.institutions(s.sessionId);
    if (list.ok) setInstitutions(list.value);
    const st = await window.m2Browser.status(s.sessionId);
    if (st.ok) setStatus(st.value);
    const rows = await window.m2Browser.lookups(s.sessionId);
    if (rows.ok) setLookups(rows.value);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    const r = await fn();
    setMessage(r.ok ? '완료' : `실패: ${r.error ?? ''}`);
    await refresh();
  };

  return (
    <section className="m2-panel m2-browser-panel">
      <h2>M2-3 연수기관 브라우저 <small>모의 기관 · 사용자 직접 로그인</small></h2>
      <p className="note">실제 기관 주소는 열지 않습니다. 로그인은 연수기관 화면에서 사용자가 직접 합니다. 과정 검색과 학습방 조회는 읽기 전용입니다.</p>
      {!session ? (
        <p>M2에 로그인한 뒤 연수기관을 선택할 수 있습니다.</p>
      ) : session.role !== 'learner' ? (
        <p>일반 사용자만 기관 브라우저를 실행할 수 있습니다.</p>
      ) : (
        <>
          <div className="buttons">
            <label>
              연수기관{' '}
              <select aria-label="연수기관 선택" value={institutionId} onChange={(e) => setInstitutionId(e.target.value)}>
                {institutions.map((row) => (
                  <option key={row.institutionId} value={row.institutionId}>
                    {row.name}{row.accountLinked ? '' : ' · 계정 미연결'}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => void run(() => {
              bumpView();
              return window.m2Browser.launch(session.sessionId, institutionId);
            })}>브라우저 실행</button>
            <button onClick={() => void run(() => window.m2Browser.beginLogin(session.sessionId))}>로그인 화면 열기</button>
            <button onClick={() => void run(() => window.m2Browser.confirmLogin(session.sessionId))}>로그인 확인</button>
            {mockLogin && (
              <button onClick={() => void run(() => window.m2Browser.mockLogin(session.sessionId))}>모의 시험 로그인</button>
            )}
          </div>
          <div className="buttons">
            <input aria-label="과정 검색어" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button onClick={() => void run(() => window.m2Browser.search(session.sessionId, query))}>과정 검색</button>
            <button onClick={() => void run(() => window.m2Browser.myRoom(session.sessionId))}>학습방·진도 조회</button>
          </div>
          <div className="buttons">
            <input aria-label="자연어 필수교육 요청" value={nlRequest} onChange={(e) => setNlRequest(e.target.value)} />
            <button onClick={() => void run(async () => {
              const epoch = viewEpochRef.current;
              const result = await window.m2Agent.ask(session.sessionId, nlRequest);
              if (epoch === viewEpochRef.current && result.ok) setAgentAnswer(result.value);
              return result;
            })}>자연어 조회</button>
            <button onClick={() => void run(() => window.m2Agent.pause(session.sessionId))}>자연어 작업 멈춤</button>
            <button onClick={() => void run(() => window.m2Agent.resume(session.sessionId))}>자연어 작업 계속</button>
            <button onClick={() => void run(() => {
              bumpView();
              return window.m2Agent.stop(session.sessionId);
            })}>자연어 작업 끝냄</button>
            <button onClick={() => void run(() => window.m2Agent.takeOver(session.sessionId))}>자연어 작업 사용자 조작</button>
            <button onClick={() => void run(() => window.m2Agent.release(session.sessionId))}>자연어 작업 에이전트 조작</button>
          </div>
          {agentAnswer && (
            <pre className="message m2-agent-answer">{agentAnswer.status === 'SUCCEEDED' ? agentAnswer.summary : `실패: ${[agentAnswer.failureReason, agentAnswer.summary].filter(Boolean).join(' · ')}`}</pre>
          )}
          <div className="buttons">
            <button onClick={() => void run(() => window.m2Browser.pause(session.sessionId))}>일시정지</button>
            <button onClick={() => void run(() => window.m2Browser.resume(session.sessionId))}>재개</button>
            <button onClick={() => void run(() => {
              bumpView();
              return window.m2Browser.stop(session.sessionId);
            })}>중지</button>
            <button onClick={() => void run(() => window.m2Browser.takeOver(session.sessionId))}>제어권 인수</button>
            <button onClick={() => void run(() => window.m2Browser.release(session.sessionId))}>제어권 반환</button>
          </div>
          {status && (
            <p className="note">
              기관 {status.institutionName ?? '없음'} · {loginLabel[status.loginState]} · {controlLabel[status.control]}
              {status.identityConfirmed ? ' · 계정 연결 확인' : ' · 계정 연결 미확인'}
              {' · '}조회 시각 {when(status.checkedAt)} · 출처 {status.source === 'mock' ? '모의 조회' : '없음'}
              {status.failureReason ? ` · 실패 사유: ${status.failureReason}` : ''}
            </p>
          )}
          {message && <pre className="message">{message}</pre>}
          <h3>조회 기록</h3>
          <table>
            <thead>
              <tr><th>종류</th><th>결과</th><th>조회 시각</th><th>출처</th><th>실패 사유</th><th>연결</th></tr>
            </thead>
            <tbody>
              {lookups.map((row) => (
                <tr key={row.id}>
                  <td>{kindLabel[row.kind]}</td>
                  <td>{row.status === 'success' ? '성공' : '실패'}</td>
                  <td>{when(row.checkedAt)}</td>
                  <td>모의 조회</td>
                  <td>{row.failureReason ?? '없음'}</td>
                  <td>
                    {row.courses.map((c) => `${c.title}${c.linkedCourseTitle ? ` → ${c.linkedCourseTitle}` : ' → 미연결'}`).join(', ')}
                    {row.myRoom.map((c) => `${c.title} ${c.progressPercent === null ? '미확인' : `${c.progressPercent}%`}${c.linkedCourseTitle ? ` → ${c.linkedCourseTitle}` : ' → 미연결'}`).join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
