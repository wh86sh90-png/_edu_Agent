import { useCallback, useEffect, useState, type JSX } from 'react';
import type { LabEnv, ResultRow, RunKind } from '../shared/ipc';
import { ELIGIBILITY_MATRIX } from '../shared/eligibility';
import { LAB_ITEMS } from '../shared/items';
import type { SessionSummary } from '../shared/types';
import { AgentPanel } from './AgentPanel';
import { ApiPanel } from './ApiPanel';
import { M2BrowserPanel } from './M2BrowserPanel';
import { M2Panel } from './M2Panel';

const RUNS: Array<{ kind: RunKind; label: string; inference?: boolean }> = [
  { kind: 'models', label: '2 모델 목록' },
  { kind: 'text', label: '3 텍스트 추론', inference: true },
  { kind: 'stream', label: '4 스트리밍', inference: true },
  { kind: 'image', label: '5 이미지 분석', inference: true },
  { kind: 'tools', label: '6 도구 호출(변형 A)', inference: true },
  { kind: 'tools_b', label: '6B 도구 호출(변형 B, A 거부 후에만)', inference: true },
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
  const inf = env?.inference;
  const modelSelected = env?.models.selected ?? null;
  const budgetOpen = (inf?.readable ?? false) && (inf?.remaining ?? 0) > 0;

  const disabledReason = (kind: RunKind, inference: boolean | undefined): string => {
    if (!live && kind !== 'usage') return '실제 계정 연동 잠금';
    if (!inference) return '';
    if (!inf?.readable) return '추론 호출 카운터를 읽지 못해 차단됨';
    if (!budgetOpen) return '추론 호출 상한 도달';
    if (!modelSelected) return '모델을 먼저 선택하세요';
    if (kind === 'tools_b' && !env?.tools.variantBAvailable) return '변형 A 가 스키마 문제로 거부된 뒤에만 사용할 수 있습니다';
    if (kind === 'tools' && env?.tools.variantARejected) return '변형 A 는 이미 거부되었습니다(6B 사용)';
    return '';
  };

  const chooseModel = async (slug: string): Promise<void> => {
    if (!slug) return;
    setBusy(true);
    try {
      const r = await window.lab.selectModel(slug);
      setMessage(r.ok ? `선택된 모델: ${r.value.selected ?? ''}` : `실패: ${r.error}`);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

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
        <h2>OpenAI ChatGPT 구독 연동 (보류)</h2>
        <p>구독 계정 실측은 보류 상태입니다. 코드와 결과는 보존하며, 다시 열려면 사용자의 새 승인이 필요합니다.</p>
        <p>
          세션: {session?.connected ? `연결됨 (${session.accountLabel ?? ''}, 플랜 사용 권한 ${session.planUsageEnabled ? '있음' : '없음'})` : '연결 안 됨'}
        </p>
        <p id="inference-counter">
          추론 호출: 사용 {inf?.used ?? '-'} / 상한 {inf?.limit ?? '-'} · 남은 {inf?.remaining ?? '-'}회
          {inf?.extended ? ' (도구 스키마 거부로 상한 확장됨)' : ''}
          {inf && !inf.readable ? ` · 카운터 오류로 추론 차단: ${inf.error ?? ''}` : ''}
        </p>
        <p id="model-picker">
          모델:{' '}
          <select
            value={modelSelected ?? ''}
            disabled={busy || (env?.models.available.length ?? 0) === 0}
            onChange={(e) => void chooseModel(e.target.value)}
          >
            <option value="">(선택하세요)</option>
            {(env?.models.available ?? []).map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>{' '}
          {modelSelected ? `선택됨: ${modelSelected}` : '모델을 직접 선택하기 전에는 추론이 차단됩니다.'}
        </p>
        <div className="buttons">
          <button disabled={busy || !live} onClick={() => void act(() => window.lab.signIn())}>1 로그인(시스템 브라우저)</button>
          {RUNS.map((r) => {
            const reason = disabledReason(r.kind, r.inference);
            return (
              <button key={r.kind} title={reason} disabled={busy || reason !== ''} onClick={() => void act(() => window.lab.run(r.kind))}>
                {r.label}
              </button>
            );
          })}
          <button disabled={busy} onClick={() => void act(() => window.lab.signOut())}>8 연결 해제</button>
        </div>
        {message && <pre className="message">{message}</pre>}
      </section>

      <ApiPanel />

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
      <AgentPanel />
      <M2Panel />
      <M2BrowserPanel />
    </main>
  );
}
