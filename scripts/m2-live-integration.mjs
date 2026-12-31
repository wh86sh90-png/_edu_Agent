// M2 LIVE 개별 시나리오 실행. 기본은 닫힌 게이트의 모의 실행.
// LIVE 는 --live, MacBook, 두 게이트, 시나리오 승인이 모두 있을 때만 연다.
// 사용: npm run build && npm run m2:live-integration -- --scenario=L1
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  connectPage,
  createUi,
  launchElectron,
  sleep,
  stopElectron,
  waitForPage,
} from './m2-cdp.mjs';
import {
  M2_FIRST_LIVE_SCENARIOS,
  M2_PLAN_MAX_COST_USD,
  M2_PLAN_MAX_REQUESTS,
  M2_SCENARIO_MAX,
  M2_SCENARIO_REQUEST,
  M2_SESSION_MAX_COST_USD,
  M2_SESSION_MAX_REQUESTS,
  assertLiveAllowed,
  assertSingleScenario,
  parseArgs,
} from './m2-live-plan.mjs';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const args = parseArgs(process.argv.slice(2));
const mode = args.live ? 'live' : 'mock';
const SECRETISH = /(sk-[A-Za-z0-9_-]{8,}|mock-portal-pass-|mock-learner-pass|Bearer\s+\S+)/gi;

function redact(text) {
  return String(text ?? '').replace(SECRETISH, '[숨김]');
}

function realUserDataDir() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab');
  return join(homedir(), '.config', 'ai-provider-test-lab');
}

function snapshotFile(path) {
  if (!existsSync(path)) return { path, missing: true, bytes: null };
  return { path, missing: false, bytes: readFileSync(path) };
}

function sameSnapshot(before) {
  const after = snapshotFile(before.path);
  if (before.missing !== after.missing) return false;
  if (before.missing) return true;
  return before.bytes.equals(after.bytes);
}

function readBudget(path) {
  if (!existsSync(path)) return { requests: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, missing: true };
  const p = JSON.parse(readFileSync(path, 'utf8'));
  return {
    requests: p.requests ?? 0,
    costUsd: (p.costMicroUsd ?? 0) / 1_000_000,
    inputTokens: p.inputTokens ?? 0,
    outputTokens: p.outputTokens ?? 0,
    missing: false,
  };
}

function ledgerFile(outDir) {
  return join(outDir, 'ledger.json');
}

function readLedger(outDir) {
  const path = ledgerFile(outDir);
  if (!existsSync(path)) return { running: null, done: [] };
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeLedger(outDir, ledger) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(ledgerFile(outDir), `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
}

function writeReport(outDir, report) {
  const safe = {
    ...report,
    evidenceSummary: redact(report.evidenceSummary),
    failureReason: report.failureReason ? redact(report.failureReason) : null,
  };
  const jsonPath = join(outDir, `${safe.scenario}-${safe.mode}.json`);
  const mdPath = join(outDir, `${safe.scenario}-${safe.mode}.md`);
  writeFileSync(jsonPath, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(mdPath, [
    `# M2 LIVE ${safe.scenario} ${safe.mode}`,
    '',
    `- 판정: ${safe.verdict}`,
    `- 실제 요청 수: ${safe.requests}`,
    `- 입력 토큰: ${safe.inputTokens}`,
    `- 출력 토큰: ${safe.outputTokens}`,
    `- 비용: $${Number(safe.costUsd).toFixed(6)}`,
    `- 모델 호출: ${safe.modelCalls}`,
    `- 도구 호출: ${safe.toolCalls}`,
    `- 도구: ${(safe.toolsUsed ?? []).join(', ') || '없음'}`,
    `- 근거: ${safe.evidenceSummary}`,
    `- 실패 사유: ${safe.failureReason ?? '없음'}`,
    `- 종료 후 게이트 닫힘: ${safe.gateClosedAfter ? '예' : '아니오'}`,
    `- 예산 요청 차이: ${safe.budgetDelta.requestDelta}`,
    `- 예산 비용 차이: $${Number(safe.budgetDelta.costDelta).toFixed(6)}`,
    `- 보고서와 예산 차이 일치: ${safe.budgetDelta.matchesReport ? '예' : '아니오'}`,
    '',
  ].join('\n'), { mode: 0o600 });
  return { jsonPath, mdPath };
}

function judge(id, answer) {
  const evidence = answer?.evidence;
  if (!answer || answer.status !== 'SUCCEEDED' || !evidence) return { verdict: 'FAIL', summary: '앱이 다시 읽은 성공 근거가 없습니다' };
  if (!evidence.officialRecordsUnchanged) return { verdict: 'FAIL', summary: '조회가 공식 실적을 바꿨습니다' };
  if (id === 'L1') {
    const ok = (answer.toolsUsed ?? []).includes('read_own_status') && evidence.topics?.some((t) => t.title === '개인정보 보호 교육' && t.progressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '본인 필수교육 현황과 미확인 진도를 다시 읽었습니다' } : { verdict: 'FAIL', summary: '본인 현황 근거가 없습니다' };
  }
  if (id === 'L2') {
    const ok = (evidence.lookupIds ?? []).length > 0 && evidence.source === 'mock' && evidence.courses?.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
    return ok ? { verdict: 'PASS', summary: '검색 근거와 P-201 연결을 확인했습니다' } : { verdict: 'FAIL', summary: '검색 연결 근거가 없습니다' };
  }
  if (id === 'L3') {
    const ok = (evidence.lookupIds ?? []).length > 0 && evidence.source === 'mock' && evidence.courses?.some((c) => c.browserProgressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '학습방 진도 미확인 근거를 확인했습니다' } : { verdict: 'FAIL', summary: '학습방 조회 근거가 없습니다' };
  }
  const linked = evidence.courses?.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
  const status = evidence.topics?.some((t) => t.title === '개인정보 보호 교육');
  const ok = linked && status && (evidence.lookupIds ?? []).length >= 2;
  return ok ? { verdict: 'PASS', summary: '현황과 검색·학습방 조회를 연결했습니다' } : { verdict: 'FAIL', summary: '연결 근거가 부족합니다' };
}

async function clickBrowser(session, text) {
  const ok = await session.evaluate(`(() => {
    const b = [...document.querySelectorAll('.m2-browser-panel button')].find((x) => x.textContent.includes(${JSON.stringify(text)}));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (!ok) throw new Error(`버튼을 찾지 못했습니다: ${text}`);
  await sleep(400);
}

let scenario;
try {
  scenario = assertSingleScenario(args.scenario);
  assertLiveAllowed({ live: args.live, platform: process.platform, env: process.env, scenario });
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}

if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) {
  console.error('먼저 npm run build 를 실행하세요');
  process.exit(1);
}

const outDir = args.outDir || join(ROOT, 'reports', 'm2-live');
mkdirSync(outDir, { recursive: true });
const ledger = readLedger(outDir);
if (ledger.running) {
  console.error('이미 실행 중인 시나리오가 있습니다');
  process.exit(1);
}
if (ledger.done.includes(scenario)) {
  console.error(`시나리오 ${scenario} 는 이미 끝나 다시 실행하지 않습니다`);
  process.exit(1);
}

const realDir = realUserDataDir();
const m1Path = join(realDir, 'lab', 'api-budget.m1-openai.json');
const m2RealPath = join(realDir, 'lab', 'api-budget.m2-openai.json');
const preserved = [snapshotFile(m1Path), snapshotFile(m2RealPath)];
const workDir = mkdtempSync(join(tmpdir(), 'm2-live-'));
const budgetFile = mode === 'live' ? m2RealPath : join(workDir, 'lab', 'api-budget.m2-openai.json');
const before = readBudget(budgetFile);
if (before.requests >= M2_SESSION_MAX_REQUESTS || before.costUsd >= M2_SESSION_MAX_COST_USD) {
  console.error('M2 세션 상한 120회 또는 $0.20 에 도달해 새 요청을 시작하지 않습니다.');
  process.exit(1);
}
if (before.requests >= M2_PLAN_MAX_REQUESTS || before.costUsd >= M2_PLAN_MAX_COST_USD) {
  console.error('M2 계획 한도 116회 또는 $0.1392 에 도달해 새 요청을 시작하지 않습니다.');
  process.exit(1);
}

writeLedger(outDir, { running: scenario, done: ledger.done });
const port = 9800 + Math.floor(Math.random() * 80);
const extraEnv = {
  AI_LAB_M2_MOCK_BROWSER_LOGIN: '1',
  AI_LAB_M2_BROWSER_HEADLESS: '1',
  AI_LAB_M2_LIVE_SCENARIO: scenario,
  AI_LAB_M2_BUDGET_PATH: budgetFile,
};
if (mode === 'live') {
  extraEnv.AI_LAB_ALLOW_API = process.env.AI_LAB_ALLOW_API;
  extraEnv.AI_LAB_ALLOW_M2_LIVE = process.env.AI_LAB_ALLOW_M2_LIVE;
  extraEnv.AI_LAB_ALLOW_M2_SCENARIO = process.env.AI_LAB_ALLOW_M2_SCENARIO;
  extraEnv.AI_LAB_API_CREDENTIALS_FROM = join(realDir, 'api-credentials');
}

const child = launchElectron(workDir, port, extraEnv);
let report;
try {
  const session = await connectPage(await waitForPage(port));
  const ui = createUi(session);
  await sleep(1500);
  const remote = session.networkUrls.filter((url) => {
    try {
      const host = new URL(url).hostname;
      return host && host !== '127.0.0.1' && host !== 'localhost' && !url.startsWith('file:') && !url.startsWith('devtools:');
    } catch {
      return false;
    }
  });
  if (mode !== 'live' && remote.some((url) => url.includes('api.openai.com') || url.includes('edu.cbe.go.kr') || url.includes('learning.neti.go.kr'))) {
    throw new Error('닫힌 게이트 실행에서 원격 요청이 감지되었습니다');
  }
  await ui.login('learner1', 'mock-learner-pass');
  await ui.waitFor('자연어 조회');
  if (scenario !== 'L1') {
    await clickBrowser(session, '브라우저 실행');
    await clickBrowser(session, '로그인 화면 열기');
    await clickBrowser(session, '모의 시험 로그인');
  }
  const current = await ui.sessionView();
  if (!current?.ok) throw new Error('세션이 없습니다');
  const asked = await session.evaluate(`window.m2Agent.ask(${JSON.stringify(current.value.sessionId)}, ${JSON.stringify(M2_SCENARIO_REQUEST[scenario])})`);
  if (!asked?.ok) throw new Error(asked?.error ?? '자연어 조회 실패');
  const answer = asked.value;
  const judged = judge(scenario, answer);
  const after = readBudget(budgetFile);
  const requestDelta = after.requests - before.requests;
  const costDelta = after.costUsd - before.costUsd;
  const paid = mode === 'live' ? answer.paidCalls : 0;
  const envAfter = await ui.env();
  report = {
    scenario,
    mode,
    verdict: judged.verdict,
    requests: mode === 'live' ? requestDelta : 0,
    inputTokens: after.inputTokens - before.inputTokens,
    outputTokens: after.outputTokens - before.outputTokens,
    costUsd: mode === 'live' ? costDelta : 0,
    modelCalls: answer.modelCalls,
    toolCalls: answer.toolCalls,
    toolsUsed: answer.toolsUsed ?? [],
    evidenceSummary: judged.summary,
    failureReason: answer.failureReason,
    gateClosedAfter: envAfter?.ok ? envAfter.value.liveAllowed === false : true,
    budgetDelta: {
      requestsBefore: before.requests,
      requestsAfter: after.requests,
      requestDelta,
      costBefore: before.costUsd,
      costAfter: after.costUsd,
      costDelta,
      inputTokensBefore: before.inputTokens,
      inputTokensAfter: after.inputTokens,
      outputTokensBefore: before.outputTokens,
      outputTokensAfter: after.outputTokens,
      matchesReport: mode === 'live' ? requestDelta === paid : requestDelta === 0 && paid === 0,
    },
    paidCalls: paid,
    maxModelCalls: M2_SCENARIO_MAX[scenario],
    firstLiveOnly: M2_FIRST_LIVE_SCENARIOS,
  };
  if (!report.budgetDelta.matchesReport) report.verdict = 'FAIL';
  if (preserved.some((row) => !sameSnapshot(row))) {
    report.verdict = 'FAIL';
    report.evidenceSummary = 'M1 예산 또는 누적 M2 예산 파일이 바뀌었습니다';
  }
  session.close();
} catch (e) {
  writeLedger(outDir, { running: null, done: ledger.done });
  await stopElectron(child);
  console.error(redact(e instanceof Error ? e.message : String(e)));
  process.exit(1);
}

await stopElectron(child);
writeReport(outDir, report);
writeLedger(outDir, { running: null, done: [...ledger.done, scenario] });
console.log(`${report.verdict} ${scenario} ${mode} 요청 ${report.requests} 비용 $${Number(report.costUsd).toFixed(6)}`);
if (report.verdict !== 'PASS') process.exit(1);
