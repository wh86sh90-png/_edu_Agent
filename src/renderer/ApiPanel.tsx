import { useCallback, useEffect, useState, type JSX } from 'react';
import type { ApiConnectionView, ApiEnv, ApiResultRow, ApiRunKind } from '../shared/apiIpc';

const RUNS: Array<{ kind: ApiRunKind; label: string }> = [
  { kind: 'text', label: '텍스트 추론' },
  { kind: 'stream', label: '스트리밍' },
  { kind: 'image', label: '이미지 분석' },
  { kind: 'tools', label: '도구 호출' },
];

const usd = (n: number) => `$${n.toFixed(4)}`;

function Connection({ c, onChange }: { c: ApiConnectionView; onChange: () => Promise<void> }): JSX.Element {
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ApiResultRow[]>([]);

  const loadRows = useCallback(async () => setRows(await window.apiLab.results(c.id)), [c.id]);
  useEffect(() => {
    void loadRows();
  }, [loadRows, c.budget.requests]);

  const act = async (fn: () => Promise<{ ok: boolean; error?: string; value?: unknown }>, okText: (v: unknown) => string) => {
    setBusy(true);
    try {
      const r = await fn();
      setMessage(r.ok ? okText(r.value) : `실패: ${r.error ?? ''}`);
    } finally {
      setBusy(false);
      await onChange();
      await loadRows();
    }
  };

  const save = async () => {
    const value = key;
    setKey(''); // 전송 직후 입력란을 비운다. 키는 화면으로 돌아오지 않는다.
    await act(() => window.apiLab.saveKey(c.id, value), () => '키를 저장했습니다.');
  };

  const b = c.budget;
  const blocked = !c.gateOpen
    ? 'API 게이트 잠금'
    : !c.key.saved
      ? '키를 먼저 저장하세요'
      : !b.readable
        ? '카운터 오류로 차단됨'
        : b.requests >= b.maxRequests
          ? '호출 상한 도달'
          : b.costUsd >= b.maxCostUsd
            ? '비용 상한 도달'
            : !c.models.selected
              ? '모델을 먼저 선택하세요'
              : '';

  return (
    <div className="api-conn" data-vendor={c.id}>
      <h3>
        {c.label} <small>{c.gateOpen ? '게이트 열림' : '게이트 잠금'}</small>
      </h3>
      <p className="note">{c.note}</p>
      <p>
        키: {c.key.saved ? `저장됨 (${c.key.savedAt ?? ''})` : '없음'}{' '}
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="API Key 입력"
          aria-label={`${c.label} API Key`}
          value={key}
          disabled={busy}
          onChange={(e) => setKey(e.target.value)}
        />{' '}
        <button disabled={busy || key.length === 0} onClick={() => void save()}>
          {c.key.saved ? '키 교체' : '키 저장'}
        </button>{' '}
        <button disabled={busy || !c.key.saved} onClick={() => void act(() => window.apiLab.deleteKey(c.id), () => '로컬 키를 삭제했습니다. 공급사 콘솔에서도 키를 폐기하세요.')}>
          키 삭제
        </button>
      </p>
      <p className="api-budget">
        호출 {b.requests} / {b.maxRequests}회 · 예상 비용 {usd(b.costUsd)} / 상한 {usd(b.maxCostUsd)} · 토큰 입력 {b.inputTokens} / 출력 {b.outputTokens}
        {b.unsettled > 0 ? ` · 사용량 미확인 ${b.unsettled}건(최악 비용으로 계산)` : ''}
        {b.readable ? '' : ` · 카운터 오류: ${b.error ?? ''}`}
      </p>
      <p>
        <button disabled={busy || !c.gateOpen || !c.key.saved} onClick={() => void act(() => window.apiLab.listModels(c.id), (v) => `모델 ${(v as { available: string[] }).available.length}개`)}>
          모델 목록
        </button>{' '}
        <select
          aria-label={`${c.label} 모델`}
          value={c.models.selected ?? ''}
          disabled={busy || c.models.available.length === 0}
          onChange={(e) => e.target.value && void act(() => window.apiLab.selectModel(c.id, e.target.value), (v) => `선택: ${(v as { selected: string }).selected}`)}
        >
          <option value="">(모델 선택)</option>
          {c.models.available.map((m) => (
            <option key={m} value={m} disabled={!c.models.priced.includes(m)}>
              {m}
              {m === c.recommendedModel ? ' (추천)' : ''}
              {c.models.priced.includes(m) ? '' : ' (가격표 없음)'}
            </option>
          ))}
        </select>
      </p>
      <div className="buttons">
        {RUNS.map((r) => (
          <button key={r.kind} title={blocked} disabled={busy || blocked !== ''} onClick={() => void act(() => window.apiLab.run(c.id, r.kind), (v) => `${(v as ApiResultRow).ok ? '성공' : '실패'}: ${(v as ApiResultRow).summary}`)}>
            {r.label}
          </button>
        ))}
      </div>
      {blocked && <p className="note">추론 차단 사유: {blocked}</p>}
      {message && <pre className="message">{message}</pre>}
      {rows.length > 0 && (
        <table>
          <thead>
            <tr><th>시각</th><th>실행</th><th>결과</th><th>증거</th><th>요약</th></tr>
          </thead>
          <tbody>
            {rows.slice(-8).map((r, i) => (
              <tr key={`${r.at}-${i}`}>
                <td>{r.at}</td>
                <td>{r.kind}</td>
                <td>{r.ok ? '성공' : '실패'}</td>
                <td>{r.evidence}</td>
                <td>{r.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function ApiPanel(): JSX.Element {
  const [env, setEnv] = useState<ApiEnv | null>(null);
  const refresh = useCallback(async () => setEnv(await window.apiLab.env()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const anyOpen = env?.connections.some((c) => c.gateOpen) ?? false;
  return (
    <section>
      <h2>공식 API Key 연결 (OpenAI · Claude · Gemini)</h2>
      <p className={anyOpen ? 'banner ok' : 'banner locked'}>
        {anyOpen
          ? 'API 게이트가 열린 연결이 있습니다. 승인한 비용 범위 안에서만 실행하세요.'
          : `API 호출 잠금: 비용 승인 전에는 모의 테스트(npm test)만 허용됩니다. (게이트 환경변수 ${env?.gateEnv ?? ''})`}
      </p>
      <p className="note">키는 이 Mac 의 보안 저장소에만 암호화해 저장되며 화면에 다시 표시되지 않습니다. 금액은 가격표 기반 추정값이고, 실제 청구액은 공급사 콘솔에서 확인합니다.</p>
      {env?.connections.map((c) => <Connection key={c.id} c={c} onChange={refresh} />)}
    </section>
  );
}
