// B 종료(68회)와 E 시작(80회) 사이의 사용량을 읽기 전용으로 조사한다.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBudgetFile, redactReport } from './m1-integration-plan.mjs';

const FROM = 68;
const TO = 80;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function readJson(path, warnings, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    warnings.push(`파일을 읽지 못했습니다: ${path}`);
    return fallback;
  }
}

const kst = (value) => {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '-';
  return `${new Date(d.getTime() + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)} KST`;
};

export function auditUsage({ reportsDir, userData }) {
  const warnings = [];
  const reports = [];
  if (existsSync(reportsDir)) {
    for (const name of readdirSync(reportsDir).sort()) {
      if (!/^m1-integration-.*\.json$/.test(name)) continue;
      const r = readJson(join(reportsDir, name), warnings, null);
      if (r?.mode === 'live') reports.push({ ...r, name });
    }
  } else warnings.push(`보고서 폴더가 없습니다: ${reportsDir}`);
  reports.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));

  const valid = (r) =>
    Number.isInteger(r.budgetBefore?.requests) &&
    Number.isInteger(r.budgetAfter?.requests) &&
    !r.budgetBefore.missing &&
    !r.budgetAfter.missing;
  const has = (r, id) => (r.scenarios ?? []).some((s) => s.id === id);
  const e = reports.find((r) => valid(r) && has(r, 'E') && r.budgetBefore.requests === TO);
  const bCandidates = reports.filter(
    (r) => valid(r) && has(r, 'B') && r.budgetAfter.requests === FROM && (!e || String(r.startedAt) <= String(e.startedAt)),
  );
  const b = bCandidates.at(-1);
  const between = reports.filter(
    (r) =>
      valid(r) &&
      r.budgetAfter.requests > r.budgetBefore.requests &&
      r.budgetBefore.requests < TO &&
      r.budgetAfter.requests > FROM,
  );

  const covered = new Set();
  for (const r of between) {
    for (let n = Math.max(FROM, r.budgetBefore.requests) + 1; n <= Math.min(TO, r.budgetAfter.requests); n++) covered.add(n);
  }

  const tasksPath = join(userData, 'agent', 'tasks.json');
  const tasksRaw = readJson(tasksPath, warnings, []);
  const tasks = Array.isArray(tasksRaw) ? tasksRaw : [];
  const events = [];
  const historyPath = join(userData, 'agent', 'history.jsonl');
  try {
    for (const line of readFileSync(historyPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        warnings.push('실행 이력에 읽을 수 없는 줄이 있습니다.');
      }
    }
  } catch {
    warnings.push(`파일을 읽지 못했습니다: ${historyPath}`);
  }

  // B 종료 후 게이트 확인까지 끝난 시각부터 E 시작 시각까지.
  const start = b ? Date.parse(b.finishedAt) : NaN;
  const end = e ? Date.parse(e.startedAt) : NaN;
  const intervalTasks = Number.isFinite(start) && Number.isFinite(end)
    ? tasks.filter((t) => {
        const created = Date.parse(t.createdAt);
        const updated = Date.parse(t.updatedAt ?? t.createdAt);
        return (created >= start && created < end) || (updated >= start && updated < end);
      })
    : [];
  const reportedTaskIds = new Set(between.flatMap((r) => (r.scenarios ?? []).map((s) => s.taskId).filter(Boolean)));
  const taskIds = new Set([...reportedTaskIds, ...intervalTasks.map((t) => t.id)]);
  const selectedTasks = tasks.filter((t) => taskIds.has(t.id)).sort((a, b2) => String(a.createdAt).localeCompare(String(b2.createdAt)));

  let budget = null;
  try {
    budget = parseBudgetFile(readFileSync(join(userData, 'lab', 'api-budget.m1-openai.json'), 'utf8'));
  } catch {
    warnings.push('누적 예산 파일을 읽지 못했습니다.');
  }

  const lines = [
    '# B 종료 후 E 시작 전 추가 호출 12회 확인 (읽기 전용)',
    '',
    `B 보고서: ${b ? `${b.name} / 종료 ${kst(b.finishedAt)}` : '찾지 못함'}`,
    `E 보고서: ${e ? `${e.name} / 시작 ${kst(e.startedAt)}` : '찾지 못함'}`,
    `현재 누적 예산: ${budget ? `${budget.requests}회 / 입력 ${budget.inputTokens} / 출력 ${budget.outputTokens} / $${budget.costUsd.toFixed(6)}` : '읽기 실패'}`,
    '',
    '## 해당 구간의 LIVE 통합 시험 보고서',
  ];
  if (!between.length) lines.push('없음');
  for (const r of between) {
    const before = r.budgetBefore;
    const after = r.budgetAfter;
    lines.push(
      `- ${r.name} / ${kst(r.startedAt)} ~ ${kst(r.finishedAt)} / 시나리오 ${(r.scenarios ?? []).map((s) => s.id).join(',') || '-'} / ${r.ok ? 'PASS' : 'FAIL'}`,
      `  - 누적 ${before.requests} → ${after.requests}회 (${after.requests - before.requests}회) / 입력 ${after.inputTokens - before.inputTokens} / 출력 ${after.outputTokens - before.outputTokens} / $${(after.costUsd - before.costUsd).toFixed(6)}`,
    );
    if (r.error) lines.push(`  - 오류: ${r.error}`);
    for (const s of r.scenarios ?? []) if (s.error) lines.push(`  - 시나리오 ${s.id} 오류: ${s.error}`);
  }
  lines.push(`보고서로 확인된 호출: ${covered.size}/12회`, `통합 시험 보고서로 확인되지 않은 호출: ${12 - covered.size}회`, '', '## 같은 시간대의 작업 실행 이력');
  if (!Number.isFinite(start) || !Number.isFinite(end)) lines.push('B 또는 E 보고서가 없어 시간 범위를 정하지 못했습니다.');
  if (!selectedTasks.length) lines.push('없음');
  for (const t of selectedTasks) {
    lines.push(
      `- ${kst(t.createdAt)} ~ ${kst(t.updatedAt)} / 작업 ${t.id} / ${t.status} / 모델 ${t.modelCalls ?? 0}회 / 도구 ${t.toolCalls ?? 0}회`,
      `  - 요청: ${String(t.request ?? '').replace(/\s+/g, ' ')}`,
      `  - 통합 시험 보고서 연결: ${reportedTaskIds.has(t.id) ? '있음' : '없음'}`,
    );
    for (const ev of events.filter((x) => x.taskId === t.id)) {
      lines.push(`  - ${kst(ev.at)} [${ev.type}] ${String(ev.summary).replace(/\s+/g, ' ')}`);
    }
  }
  lines.push('', '기존 보고서, 실행 이력, API Key, 누적 예산은 변경하지 않았습니다.');
  return redactReport(lines.join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const userData = arg('user-data') ?? (process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab')
    : join(homedir(), '.config', 'ai-provider-test-lab'));
  console.log(auditUsage({ reportsDir: arg('reports') ?? join(ROOT, 'reports'), userData }));
}
