import { useCallback, useEffect, useState, type JSX } from 'react';
import type { LabEnv, ResultRow, RunKind } from '../shared/ipc';
import { ELIGIBILITY_MATRIX } from '../shared/eligibility';
import { LAB_ITEMS } from '../shared/items';
import type { SessionSummary } from '../shared/types';

const RUNS: Array<{ kind: RunKind; label: string }> = [
  { kind: 'models', label: '2 모델 목록' },
  { kind: 'text', label: '3 텍스트 추론' },
  { kind: 'stream', label: '4 스트리밍' },
  { kind: 'image', label: '5 이미지 분석' },
  { kind: 'tools', label: '6 도구 호출' },
  { kind: 'persistence', label: '7 재시작 후 세션 확인' },
  { kind: 'usage', label: '9 사용량 안내' },
];

export function App(): JSX.Element {
  const [env, setEnv] = useState<LabEnv | null>(null);
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setEnv(await window.lab.env());
    setRows(await window.lab.results());
    const s = await window.lab.session();
    setSession(s.ok ? s.value : null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const act = async (fn: () => Promise<{ ok: boolean } & Record<string, unknown>>): Promise<void> => {
    setBusy(true);
    setMessage('');
    try {
      const r = (await fn()) as { ok: boolean; value?: { summary: string }; error?: string };
      setMessage(r.ok ? (r.value?.summary ?? '완료') : `실패: ${r.error ?? ''}`);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const live = env?.liveAllowed ?? false;

  return (
    <main>
      <h1>AI Provider Test Lab <small>M0 기술검증 · 가상 데이터 전용</small></h1>

      <section className={live ? 'banner ok' : 'banner locked'}>
        {live
          ? '실제 계정 연동 게이트가 열려 있습니다. 사용자 동의 범위 내에서만 실행하세요.'
          : `실제 계정 연동 잠금: 기관용 적격성 확인과 사용자 동의 전에는 로그인/모델 호출이 차단됩니다. (게이트 환경변수 ${env?.liveGateEnv ?? ''} 미설정)`}
        <div>
          보안 저장소: {env ? `${env.secureStorage.backend} / ${env.secureStorage.available ? '사용 가능' : '사용 불가(로그인 차단)'}` : '...'} · 플랫폼: {env?.platform}
        </div>
      </section>

      <section>
        <h2>적격성 판정 (공급사 × 연동 방식, 3축 분리)</h2>
        <table>
          <thead>
            <tr><th>대상</th><th>인증 기술</th><th>실제 동작</th><th>기관용 배포</th></tr>
          </thead>
          <tbody>
            {ELIGIBILITY_MATRIX.map((r) => (
              <tr key={`${r.provider}/${r.mode}`}>
                <td>{r.label}</td>
                <td title={r.authTechnical.summary}>{r.authTechnical.verdict} <em>({r.authTechnical.evidence})</em></td>
                <td title={r.actualOperation.summary}>{r.actualOperation.verdict} <em>({r.actualOperation.evidence})</em></td>
                <td title={r.institutionalDeployment.summary}>{r.institutionalDeployment.verdict} <em>({r.institutionalDeployment.evidence})</em></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>OpenAI ChatGPT (직접 모델 호출)</h2>
        <p>
          세션: {session?.connected ? `연결됨 (${session.accountLabel ?? ''}, 플랜 사용 권한 ${session.planUsageEnabled ? '있음' : '없음'})` : '연결 안 됨'}
        </p>
        <div className="buttons">
          <button disabled={busy || !live} onClick={() => void act(() => window.lab.signIn())}>1 로그인(시스템 브라우저)</button>
          {RUNS.map((r) => (
            <button key={r.kind} disabled={busy || (!live && r.kind !== 'usage')} onClick={() => void act(() => window.lab.run(r.kind))}>
              {r.label}
            </button>
          ))}
          <button disabled={busy} onClick={() => void act(() => window.lab.signOut())}>8 연결 해제</button>
        </div>
        {message && <pre className="message">{message}</pre>}
      </section>

      <section>
        <h2>검증 결과 (이 앱에서 실측한 결과만 표시 · 모의 테스트 결과는 npm test)</h2>
        <table>
          <thead>
            <tr><th>#</th><th>항목</th><th>상태</th><th>증거</th><th>메모</th></tr>
          </thead>
          <tbody>
            {LAB_ITEMS.map((i) => {
              const r = rows.find((x) => x.itemId === i.id);
              return (
                <tr key={i.id}>
                  <td>{i.id}</td>
                  <td>{i.title}</td>
                  <td className={`st-${r?.status ?? 'NOT_TESTED'}`}>{r?.status ?? 'NOT_TESTED'}</td>
                  <td>{r?.evidence ?? '-'}</td>
                  <td>{r?.note ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </main>
  );
}
