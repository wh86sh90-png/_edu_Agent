// M1 통합 시험: Electron 스모크와 같은 CDP 기동에 Playwright 를 붙인다.
// 기본은 MOCK. LIVE 는 --live 와 MacBook, 두 게이트가 모두 있을 때만 연다.
// 브라우저는 모델/스크립트 모델이 조작하고, 이 스크립트는 Test Lab 화면만 누른다.
// 사용: npm run build && node scripts/m1-integration.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { assertCertificatePreserved, snapshotDownloads, verifyNewCertificate } from './m1-certificate.mjs';
import {
  LIVE_API_GATE,
  LIVE_M1_GATE,
  LIVE_RUN_LIMITS,
  M1_MAX_COST_USD,
  M1_MAX_REQUESTS,
  SCENARIO_PLAN,
  approvalAction,
  assertBudgetWithinCap,
  assertDLiveStartBudget,
  assertInitialState,
  assertLiveAllowed,
  assertLiveBudgetPresent,
  assertLiveScenario,
  assertRemainingLiveBudget,
  assertBothGatesClosed,
  assertOpenAiKeySaved,
  assertScenarioResult,
  assertUsageDelta,
  dFailureClassification,
  dVerificationSteps,
  lockPidFromTarget,
  parseArgs,
  parseBudgetFile,
  persistedTaskDetails,
  readBudgetSnapshot,
  redactReport,
  scenarioDetails,
  scenarioIds,
  seedLmsData,
} from './m1-integration-plan.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const args = parseArgs(process.argv.slice(2));
const mode = args.live ? 'live' : 'mock';

let earlyError = '';
try {
  assertLiveAllowed({ live: args.live, platform: process.platform, env: process.env });
  assertLiveScenario(args.live, args.scenario, process.env);
  if (args.mockDEarlyExit && (args.live || args.scenario !== 'D')) {
    throw new Error('--mock-d-early-exit는 MOCK 시나리오 D에서만 사용할 수 있습니다.');
  }
} catch (e) {
  earlyError = e instanceof Error ? e.message : String(e);
}

/** Linux CI/클라우드는 safeStorage 가 basic_text 이면 저장을 거부한다. 시험용 Secret Service 세션에서만 모의 계정을 저장한다. */
if (!earlyError && process.platform === 'linux' && !process.env.M1_INTEGRATION_SESSION) {
  const inner = [
    'echo "" | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1 || true',
    'eval "$(gnome-keyring-daemon --start --components=secrets)"',
    'export M1_INTEGRATION_SESSION=1',
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(new URL(import.meta.url).pathname)} ${process.argv.slice(2).map((a) => JSON.stringify(a)).join(' ')}`,
  ].join('\n');
  const wrapped = spawnSync('dbus-run-session', ['--', 'bash', '-lc', inner], { stdio: 'inherit', env: process.env });
  process.exit(wrapped.status ?? 1);
}
const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let activeApp = null;
let certificateBaseline = null;
const ownedElectronPids = new Set();

function realUserDataDir() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab');
  return join(homedir(), '.config', 'ai-provider-test-lab');
}

function userDataDir() {
  if (args.userData) return args.userData;
  // MOCK 은 MacBook 에서도 임시 데이터를 쓴다. LIVE 만 기존 앱 데이터와 보안 저장소를 쓴다.
  if (mode === 'live') return realUserDataDir();
  return mkdtempSync(join(tmpdir(), 'lab-m1-integration-'));
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function assertAppDataFree(dir) {
  const lock = join(dir, 'SingletonLock');
  if (existsSync(lock)) {
    let pid = null;
    try {
      pid = lockPidFromTarget(readlinkSync(lock));
    } catch {
      pid = null;
    }
    if (!pid || processAlive(pid)) {
      throw new Error('같은 앱 데이터 경로로 Test Lab 이 이미 실행 중입니다. 종료한 뒤 다시 시작하세요.');
    }
  }
  const listed = spawnSync('ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' });
  const needle = `--user-data-dir=${dir}`;
  if ((listed.stdout ?? '').split('\n').some((line) => line.includes(needle) && !line.includes('m1-integration.mjs'))) {
    throw new Error('같은 앱 데이터 경로로 Test Lab 이 이미 실행 중입니다. 종료한 뒤 다시 시작하세요.');
  }
}

function budgetPath(dir) {
  return join(dir, 'lab', 'api-budget.m1-openai.json');
}

function lmsPath(dir) {
  return join(dir, 'mock-lms', 'data.json');
}

function readJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readBudget(dir) {
  const path = budgetPath(dir);
  if (!existsSync(path)) return readBudgetSnapshot(null);
  return parseBudgetFile(readFileSync(path, 'utf8'));
}

function readBudgetRaw(dir) {
  const path = budgetPath(dir);
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function resetLmsOnly(dir) {
  mkdirSync(join(dir, 'mock-lms'), { recursive: true });
  writeFileSync(lmsPath(dir), `${JSON.stringify(seedLmsData(), null, 2)}\n`, { mode: 0o600 });
}

function childEnv(forceClosed = false) {
  const env = { ...process.env };
  delete env.ELECTRON_RENDERER_URL;
  delete env.AI_LAB_M1_RUN_LIMIT;
  delete env.AI_LAB_M1_MOCK_CONTROL;
  if (mode === 'mock' && !forceClosed) {
    env.AI_LAB_M1_MOCK_CONTROL = args.mockDEarlyExit && args.scenario === 'D' ? 'early-exit' : '1';
  }
  if (mode === 'live' && !forceClosed && LIVE_RUN_LIMITS[args.scenario]) {
    env.AI_LAB_M1_RUN_LIMIT = String(LIVE_RUN_LIMITS[args.scenario]);
  }
  if (mode === 'mock' || forceClosed) {
    env.AI_LAB_ALLOW_API = '';
    env.AI_LAB_ALLOW_M1_LIVE = '';
    env.AI_LAB_ALLOW_LIVE = '';
  }
  return env;
}

async function waitForPage(port) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (list.some((t) => t.type === 'page' && String(t.url).startsWith('file://'))) return;
    } catch {
      /* 기동 중 */
    }
    await sleep(400);
  }
  throw new Error('Electron 화면을 찾지 못했습니다. Test Lab 이 이미 실행 중이면 종료한 뒤 다시 시도하세요.');
}

function descendantPids(rootPid) {
  const listed = spawnSync('ps', ['-ax', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  const children = new Map();
  for (const line of (listed.stdout ?? '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (!pid || !ppid) continue;
    const list = children.get(ppid) ?? [];
    list.push(pid);
    children.set(ppid, list);
  }
  const found = [];
  const stack = [...(children.get(rootPid) ?? [])];
  while (stack.length) {
    const pid = stack.pop();
    if (!pid || found.includes(pid)) continue;
    found.push(pid);
    stack.push(...(children.get(pid) ?? []));
  }
  return found;
}

function killOwnedPid(pid, signal) {
  if (!pid || !ownedElectronPids.has(pid)) return;
  try {
    process.kill(pid, signal);
  } catch {
    /* 이미 종료됨 */
  }
}

function ownedTree(child) {
  if (!child?.pid || !ownedElectronPids.has(child.pid)) return [];
  const tree = [child.pid, ...descendantPids(child.pid)];
  for (const pid of tree) ownedElectronPids.add(pid);
  return tree;
}

function treeAlive(pids) {
  return pids.some((pid) => processAlive(pid));
}

async function waitForTreeExit(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!treeAlive(pids)) return true;
    await sleep(100);
  }
  return !treeAlive(pids);
}

async function stopElectron(child) {
  const tree = ownedTree(child);
  if (tree.length === 0) return;
  for (const pid of tree) {
    if (processAlive(pid)) killOwnedPid(pid, 'SIGTERM');
  }
  if (await waitForTreeExit(tree, 5_000)) {
    for (const pid of tree) ownedElectronPids.delete(pid);
    return;
  }
  for (const pid of tree) {
    if (processAlive(pid)) killOwnedPid(pid, 'SIGKILL');
  }
  if (!(await waitForTreeExit(tree, 3_000))) {
    throw new Error('Electron 종료를 확인하지 못했습니다');
  }
  for (const pid of tree) ownedElectronPids.delete(pid);
}

async function confirmElectronExited() {
  if (activeApp) await closeApp(activeApp);
  for (const pid of [...ownedElectronPids]) {
    if (processAlive(pid)) throw new Error('Electron 종료를 확인하지 못했습니다');
    ownedElectronPids.delete(pid);
  }
  return true;
}

async function launchApp(dir, forceClosed = false) {
  assertAppDataFree(dir);
  const port = 9500 + Math.floor(Math.random() * 200);
  const launchArgs = ['.', `--user-data-dir=${dir}`, `--remote-debugging-port=${port}`];
  if (process.platform !== 'darwin') launchArgs.splice(1, 0, '--no-sandbox', '--password-store=gnome-libsecret');
  const child = spawn(electronPath, launchArgs, { cwd: ROOT, stdio: 'ignore', env: childEnv(forceClosed) });
  if (child.pid) ownedElectronPids.add(child.pid);
  const app = { child, browser: null, page: null, dir };
  activeApp = app;
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  try {
    try {
      await waitForPage(port);
    } catch (e) {
      if (exited) throw new Error('Electron 이 바로 종료되었습니다. 같은 앱 데이터를 쓰는 Test Lab 을 종료하세요.');
      throw e;
    }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    app.browser = browser;
    const context = browser.contexts()[0];
    const page = context?.pages().find((p) => p.url().startsWith('file://')) ?? context?.pages()[0];
    if (!page) throw new Error('Playwright 가 Electron 화면을 열지 못했습니다');
    app.page = page;
    await page.getByRole('heading', { name: /M1 브라우저 에이전트/ }).waitFor({ timeout: 20_000 });
    await waitForApiEnv(page);
    return app;
  } catch (e) {
    await closeApp(app);
    throw e;
  }
}

async function waitForApiEnv(page) {
  const deadline = Date.now() + 20_000;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const apiEnv = await page.evaluate(async () => window.apiLab.env());
      if (apiEnv && Array.isArray(apiEnv.connections) && apiEnv.connections.some((c) => c.id === 'openai')) return apiEnv;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    await sleep(200);
  }
  throw new Error(`앱 초기화가 끝나기 전에 API 연결 상태를 읽지 못했습니다${lastError ? `: ${lastError}` : ''}`);
}

async function closeApp(app) {
  if (!app) return;
  try {
    await app.browser?.close();
  } catch {
    /* 연결 종료 */
  }
  await stopElectron(app.child);
  if (activeApp === app) activeApp = null;
}

async function statusOf(page) {
  return page.evaluate(async () => {
    const s = await window.agentLab.status();
    const e = await window.agentLab.env();
    const a = await window.apiLab.env();
    return {
      status: s.ok ? s.value : null,
      env: e.ok ? e.value : null,
      apiEnv: a && Array.isArray(a.connections) ? a : null,
      openai: a && Array.isArray(a.connections) ? a.connections.find((c) => c.id === 'openai') ?? null : null,
      m1LiveAllowed: e.ok ? e.value.m1LiveAllowed : null,
      apiGateOpen: a && Array.isArray(a.connections) ? a.connections.find((c) => c.id === 'openai')?.gateOpen ?? null : null,
    };
  });
}

async function ensureVirtualCredentials(page, env, details) {
  if (!env?.credentialsSaved && mode !== 'live') {
    const panel = page.locator('.agent-panel');
    await panel.getByLabel('가상 아이디').fill('EMP-0001');
    await panel.getByLabel('가상 비밀번호').fill('mock-lms-pass-0001');
    await panel.getByRole('button', { name: '자격증명 저장' }).click();
    try {
      await page.getByText('가상 계정 저장: 됨').waitFor({ timeout: 10_000 });
    } catch {
      const message = await panel.locator('.message').textContent().catch(() => '');
      throw new Error(`가상 계정 저장에 실패했습니다${message ? `: ${message}` : ''}`);
    }
  }
  const checked = await page.evaluate(async () => window.agentLab.precheckCredentials());
  const precheck = checked?.ok
    ? checked.value
    : { ok: false, reason: 'error', message: '가상 계정 로그인 사전 검증을 실행하지 못했습니다. 모델을 호출하지 않고 중단합니다. Test Lab 에서 모의 LMS 가상 계정을 다시 등록한 뒤 시험을 다시 실행하세요.' };
  details.credentialPrecheck = precheck;
  if (!precheck?.ok) throw new Error(precheck?.message || '가상 계정 로그인 사전 검증에 실패했습니다');
}

async function startScenario(page, scenarioId) {
  const plan = SCENARIO_PLAN[scenarioId];
  const panel = page.locator('.agent-panel');
  if (mode === 'mock') {
    await panel.getByRole('button', { name: `시나리오 ${scenarioId}` }).click();
    return;
  }
  await panel.getByLabel('실제 모델 요청').fill(plan.request);
  await panel.getByLabel('목표').selectOption(plan.goalKind);
  await panel.getByLabel('과정 ID').fill(plan.courseId);
  await panel.getByLabel('과정명').fill(plan.courseTitle);
  await panel.getByRole('button', { name: '실제 모델로 실행' }).click();
}

function bannerOf(pending) {
  if (!pending) return '';
  return `승인 요청: ${pending.subject.action} / 대상 ${pending.subject.target}`;
}

async function clickPanel(page, name) {
  await page.locator('.agent-panel').getByRole('button', { name, exact: true }).click();
}

async function waitForControlState(page, predicate, message) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const snap = await statusOf(page);
    if (snap.status && predicate(snap.status)) return snap.status;
    await sleep(100);
  }
  throw new Error(message);
}

function lmsUnchanged(dir) {
  return isDeepStrictEqual(readJson(lmsPath(dir)), seedLmsData());
}

async function staleApprovalBlocked(page, id) {
  const result = await page.evaluate(async (approvalId) => window.agentLab.decide(approvalId, true), id);
  return result?.ok === true && result.value === false;
}

async function exerciseControl(page, dir, notes, details, original) {
  const control = {
    taken: false,
    unchanged: false,
    released: false,
    originalApprovalId: original.id,
    newApprovalId: null,
    staleApprovalBlocked: false,
    unchangedBeforeDecision: false,
    rejected: false,
    unchangedAfterRejection: false,
  };
  details.control = control;
  details.activeVerificationStep = 'beforeTakeover';
  if (!lmsUnchanged(dir)) throw new Error('시나리오 D: 승인 전에 모의 LMS 데이터가 변경되었습니다.');
  control.beforeTakeoverUnchanged = true;
  details.activeVerificationStep = 'takeover';
  await clickPanel(page, '제어권 인수');
  const taken = await waitForControlState(
    page,
    (s) => s.task?.status === 'USER_CONTROL' && s.browser === 'user' && (s.events ?? []).some((e) => e.summary.startsWith('USER_CONTROL:')),
    '시나리오 D: 사용자 제어권 인수를 확인하지 못했습니다.',
  );
  control.taken = true;
  notes.push('제어권 인수 후 상태 USER_CONTROL / 브라우저 user');

  const activity = () => JSON.stringify({
    events: persistedEvents(dir).filter((e) => e.taskId === taken.task.id).map((e) => [e.type, e.summary]),
    lms: readJson(lmsPath(dir)),
    requests: readBudget(dir).requests,
  });
  const before = activity();
  details.activeVerificationStep = 'staleDuringControl';
  if (!(await staleApprovalBlocked(page, original.id))) {
    throw new Error('시나리오 D: 제어권 인수로 취소된 승인 요청이 차단되지 않았습니다.');
  }
  control.staleDuringControl = true;
  details.activeVerificationStep = 'paused';
  await sleep(1_000);
  const held = await statusOf(page);
  if (held.status?.task?.status !== 'USER_CONTROL' || held.status?.browser !== 'user' || held.status?.pendingApproval || activity() !== before || !lmsUnchanged(dir)) {
    throw new Error('시나리오 D: 사용자 제어 중 에이전트 또는 LMS 상태가 변경되었습니다.');
  }
  control.unchanged = true;
  notes.push('사용자 제어 중 1초 동안 실행 기록·API 호출·LMS 데이터 변경 없음');

  details.activeVerificationStep = 'release';
  await clickPanel(page, '제어권 반환');
  await waitForControlState(
    page,
    (s) => (s.events ?? []).some((e) => e.summary.startsWith('RUNNING: 제어권이 반환되어')),
    '시나리오 D: 제어권 반환을 확인하지 못했습니다.',
  );
  control.released = true;
  notes.push('제어권 반환 확인');
  details.activeVerificationStep = '';
}

async function rejectNewEnrollment(page, dir, notes, details, pending) {
  const c = details.control;
  details.activeVerificationStep = 'newApproval';
  if (!c?.released) throw new Error('시나리오 D: 제어권 반환 전 수강 신청 승인 요청입니다.');
  if (!pending.id || pending.id === c.originalApprovalId) {
    throw new Error('시나리오 D: 제어권 반환 후 승인 요청이 새로 생성되지 않았습니다.');
  }
  if (pending.subject.target !== '개인정보 보호 교육' && pending.subject.target !== 'C-101') {
    throw new Error('시나리오 D: 예상하지 않은 과정의 수강 신청 승인 요청입니다.');
  }
  const first = !c.newApprovalId;
  if (first) c.newApprovalId = pending.id;

  details.activeVerificationStep = 'staleAfterRelease';
  if (!(await staleApprovalBlocked(page, c.originalApprovalId))) {
    throw new Error('시나리오 D: 이전 승인 요청이 반환 후에도 차단되지 않았습니다.');
  }
  c.staleAfterRelease = true;
  details.activeVerificationStep = 'beforeRejection';
  await sleep(500);
  const waiting = await statusOf(page);
  if (waiting.status?.pendingApproval?.id !== pending.id || !lmsUnchanged(dir)) {
    throw new Error('시나리오 D: 새 승인 대기 중 승인 요청 또는 LMS 데이터가 변경되었습니다.');
  }
  c.staleApprovalBlocked = true;
  c.unchangedBeforeDecision = true;

  details.activeVerificationStep = 'rejection';
  await page.locator('.agent-panel .banner').getByRole('button', { name: '거부', exact: true }).click();
  const rejected = await waitForControlState(
    page,
    (s) => {
      const events = (s.events ?? []).map((e) => e.summary);
      const released = events.findIndex((e) => e.startsWith('RUNNING: 제어권이 반환되어'));
      return released >= 0 && events.slice(released + 1).includes('click 거부/실패: 사용자가 승인하지 않았습니다') && s.pendingApproval?.id !== pending.id;
    },
    '시나리오 D: 새 수강 신청 승인 요청의 거부를 확인하지 못했습니다.',
  );
  if (!rejected || !lmsUnchanged(dir)) throw new Error('시나리오 D: 수강 신청 거부 후 LMS 데이터가 변경되었습니다.');
  c.rejected = true;
  c.unchangedAfterRejection = true;
  notes.push(`거부: ${pending.subject.action} / ${pending.subject.target}`);
  details.activeVerificationStep = '';
}

function persistedTasks(dir) {
  try {
    const tasks = readJson(join(dir, 'agent', 'tasks.json'));
    return Array.isArray(tasks) ? tasks : [];
  } catch {
    return [];
  }
}

function persistedEvents(dir) {
  try {
    const path = join(dir, 'agent', 'history.jsonl');
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

async function runScenario(dir, scenarioId) {
  const details = { id: scenarioId, status: null, verdict: '', note: '', approvals: [], events: [], eventLog: [] };
  const previousTaskIds = persistedTasks(dir).map((t) => t.id);
  let started = false;
  let app = null;
  let last = null;
  let previousDownloads = {};
  const collect = () => {
    let snapshot = null;
    if (started) {
      const persisted = persistedTaskDetails(persistedTasks(dir), persistedEvents(dir), previousTaskIds);
      const live = last?.status;
      const liveTask = live?.task && !previousTaskIds.includes(live.task.id) ? live.task : null;
      if (persisted) {
        snapshot = {
          task: { ...(liveTask ?? {}), ...persisted.task },
          events: persisted.events.length >= (liveTask ? (live.events ?? []).length : 0) ? persisted.events : live.events,
          apiUsage: live?.apiUsage,
          downloads: live?.downloads,
        };
      } else if (liveTask) {
        snapshot = live;
      }
    }
    let lms = null;
    try {
      lms = readJson(lmsPath(dir));
    } catch {
      /* LMS 파일을 읽지 못한 상태를 보고서에 남긴다 */
    }
    return scenarioDetails(scenarioId, details, snapshot, lms);
  };

  try {
    if (scenarioId === 'E') {
      previousDownloads = snapshotDownloads(dir);
      certificateBaseline = previousDownloads;
    }
    resetLmsOnly(dir);
    const before = readJson(lmsPath(dir));
    assertInitialState(scenarioId, before);
    app = await launchApp(dir);
    const notes = details.approvals;
    let enrollApproved = false;
    try {
      const first = await statusOf(app.page);
      if (!first.env?.lmsOrigin?.startsWith('http://127.0.0.1:')) throw new Error('모의 LMS 가 루프백에서 시작되지 않았습니다');
      if (mode === 'mock' && first.env.liveModelAllowed) throw new Error('MOCK 실행인데 실제 모델 게이트가 열려 있습니다');
      if (mode === 'live') {
        if (!first.env.liveModelAllowed) throw new Error('LIVE 게이트가 앱에서 열리지 않았습니다');
        assertOpenAiKeySaved(first.apiEnv);
      }
      await ensureVirtualCredentials(app.page, first.env, details);
      if (mode === 'live' && scenarioId === 'D') assertDLiveStartBudget(readBudgetRaw(dir));
      started = true;
      await startScenario(app.page, scenarioId);
      const timeoutMs = mode === 'live' ? 6 * 60_000 : 90_000;
      const deadline = Date.now() + timeoutMs;
      let controlDone = scenarioId !== 'D';
      while (Date.now() < deadline) {
        last = await statusOf(app.page);
        const pending = last.status?.pendingApproval;
        const current = last.status;
        const loggedIn = current?.task && !previousTaskIds.includes(current.task.id) && (current.events ?? []).some((e) => e.summary === '로그인 성공');
        const enrollmentPending = pending && /수강 신청/.test(pending.subject.action);
        if (!controlDone && loggedIn && enrollmentPending) {
          await exerciseControl(app.page, dir, notes, details, pending);
          controlDone = true;
          continue;
        } else if (pending && scenarioId === 'D' && enrollmentPending) {
          await rejectNewEnrollment(app.page, dir, notes, details, pending);
        } else if (pending) {
          const action = approvalAction(scenarioId, bannerOf(pending), mode);
          if (action === 'approve' || action === 'reject') {
            if (action === 'approve' && /수강 신청/.test(pending.subject.action)) {
              enrollApproved = true;
              details.enrollApproved = true;
            }
            await app.page.locator('.agent-panel .banner').getByRole('button', { name: action === 'approve' ? '승인' : '거부' }).click();
            notes.push(`${action === 'approve' ? '승인' : '거부'}: ${pending.subject.action} / ${pending.subject.target}`);
          }
        }
        const st = last.status?.task?.status;
        if (st && ['SUCCEEDED', 'FAILED', 'STOPPED', 'BUDGET_EXHAUSTED'].includes(st) && !last.status.busy) break;
        await sleep(scenarioId === 'D' && !controlDone ? 100 : 400);
      }
      last = await statusOf(app.page);
      const task = last.status?.task;
      if (!task || !['SUCCEEDED', 'FAILED', 'STOPPED', 'BUDGET_EXHAUSTED'].includes(task.status)) {
        throw new Error(`시나리오 ${scenarioId} 가 제한 시간 안에 끝나지 않았습니다`);
      }
      if (!controlDone) notes.push('제어권 확인을 작업 종료 전에 수행하지 못했습니다');
      const lms = readJson(lmsPath(dir));
      const pdfCourseIds = (last.status.downloads ?? []).filter((d) => d.isPdf).map((d) => d.courseId);
      if (scenarioId === 'E') {
        details.certificate = verifyNewCertificate(dir, previousDownloads);
        assertCertificatePreserved(dir, previousDownloads, details.certificate);
      }
      const result = {
        mode,
        status: task.status,
        verdict: task.verdict ? `${task.verdict.ok ? '확인' : '미확인'} ${task.verdict.evidence}` : '',
        note: task.note ?? '',
        lms,
        pdfCourseIds,
        enrollApproved,
        events: (last.status.events ?? []).map((e) => e.summary),
        usage: last.status.apiUsage,
        control: details.control,
        modelFinalResponse: persistedTasks(dir).find((t) => t.id === task.id)?.modelFinalResponse,
        pdfFileVerified: Boolean(details.certificate),
      };
      if (scenarioId === 'D') {
        if (!details.control) details.activeVerificationStep = 'initialApproval';
        else if (details.control.released && !details.control.newApprovalId) details.activeVerificationStep = 'newApproval';
        else details.activeVerificationStep = 'final';
      }
      assertScenarioResult(scenarioId, {
        ...result,
        termination: persistedTasks(dir).find((t) => t.id === task.id)?.termination ?? task.termination,
      });
      if (scenarioId === 'D') {
        details.finalVerification = 'PASS';
        details.activeVerificationStep = '';
      }
      return {
        ...collect(),
        id: scenarioId,
        ok: true,
        status: task.status,
        verdict: result.verdict,
        note: result.note,
        pdfCourseIds,
        enrollApproved,
        approvals: notes,
        usage: result.usage,
      };
    } catch (e) {
      try {
        last = await statusOf(app.page);
      } catch {
        /* 저장된 이력으로 보고서를 만든다 */
      }
      throw e;
    } finally {
      await closeApp(app);
    }
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const collected = collect();
    if (scenarioId === 'D') {
      collected.verificationSteps = dVerificationSteps(collected, error.message);
      collected.failureClassification = dFailureClassification(collected, error.message);
    }
    error.scenarioDetails = collected;
    throw error;
  }
}

async function assertGatesClosed(dir) {
  await confirmElectronExited();
  assertAppDataFree(dir);
  const app = await launchApp(dir, true);
  try {
    const snap = await statusOf(app.page);
    return assertBothGatesClosed(snap);
  } finally {
    await closeApp(app);
    await confirmElectronExited();
  }
}

function writeReport(rawReport, userDir) {
  const secrets = [];
  try {
    const lms = readJson(lmsPath(userDir));
    for (const u of lms?.users ?? []) if (typeof u.password === 'string') secrets.push(u.password);
  } catch {
    /* LMS 파일을 읽지 못해도 기본 마스킹을 적용한다 */
  }
  const report = redactReport(rawReport, secrets);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(ROOT, 'reports');
  mkdirSync(dir, { recursive: true });
  const jsonPath = join(dir, `m1-integration-${stamp}.json`);
  const mdPath = join(dir, `m1-integration-${stamp}.md`);
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    `# M1 통합 시험 보고서`,
    ``,
    `- 모드: ${report.mode}`,
    `- 플랫폼: ${report.platform}`,
    `- 시작: ${report.startedAt}`,
    `- 종료: ${report.finishedAt}`,
    `- 결과: ${report.ok ? 'PASS' : 'FAIL'}`,
    `- 업무 결과: ${report.businessResult}`,
    `- Electron 종료: ${report.electronExited ? '확인' : '확인 실패'}`,
    `- 실제 모델 게이트: ${report.liveModelGateClosed ? '닫힘 확인' : '닫힘 확인 실패'}`,
    `- API 게이트: ${report.apiGateClosed ? '닫힘 확인' : '닫힘 확인 실패'}`,
    `- M1 사용량 전: ${report.budgetBefore.requests}회 / 입력 ${report.budgetBefore.inputTokens} / 출력 ${report.budgetBefore.outputTokens} / $${report.budgetBefore.costUsd.toFixed(4)}`,
    `- M1 사용량 후: ${report.budgetAfter.requests}회 / 입력 ${report.budgetAfter.inputTokens} / 출력 ${report.budgetAfter.outputTokens} / $${report.budgetAfter.costUsd.toFixed(4)} (상한 ${M1_MAX_REQUESTS}회 / $${M1_MAX_COST_USD.toFixed(2)})`,
    `- 이번 실행 사용량: ${report.budgetAfter.requests - report.budgetBefore.requests}회 / $${(report.budgetAfter.costUsd - report.budgetBefore.costUsd).toFixed(6)}`,
    `- 잔여 허용량: ${Math.max(0, M1_MAX_REQUESTS - report.budgetAfter.requests)}회 / $${Math.max(0, M1_MAX_COST_USD - report.budgetAfter.costUsd).toFixed(6)}`,
    ...(mode === 'live' && LIVE_RUN_LIMITS[args.scenario] ? [`- 이번 시나리오 호출 상한: ${LIVE_RUN_LIMITS[args.scenario]}회`] : []),
    ``,
    `## 시나리오`,
    ``,
  ];
  for (const s of report.scenarios) {
    lines.push(`### ${s.id} ${SCENARIO_PLAN[s.id]?.title ?? ''}`);
    lines.push(`- 판정: ${s.ok ? 'PASS' : 'FAIL'}`);
    lines.push(`- 작업 상태: ${s.status ?? '-'}`);
    lines.push(`- 근거: ${s.verdict || s.error || '-'}`);
    if (s.error && s.verdict) lines.push(`- 오류: ${s.error}`);
    if (s.note) lines.push(`- 작업 메모: ${s.note}`);
    if (s.credentialPrecheck) lines.push(`- 가상 계정 사전 검증: ${s.credentialPrecheck.ok ? '성공' : '실패'} / ${s.credentialPrecheck.message}`);
    if (typeof s.modelCalls === 'number') lines.push(`- 작업 호출 수: 모델 ${s.modelCalls}회 / 도구 ${s.toolCalls ?? 0}회`);
    if (s.lms) {
      const state = !s.lms.readable ? '읽기 실패' : s.lms.enrolled ? '신청됨' : '미신청';
      lines.push(`- 모의 LMS 신청 상태: ${s.lms.courseId ?? '-'} ${state}`);
      lines.push(`- 모의 LMS 신청 목록: ${s.lms.enrollments.map((e) => `${e.userId} ${e.courseId}`).join(', ') || '없음'}`);
    }
    if (typeof s.modelFinalResponse === 'string') lines.push(`- 모델 최종 응답: ${s.modelFinalResponse.replace(/\r?\n/g, ' ')}`);
    if (s.termination) lines.push(`- 종료 원인 [${s.termination.code}]: ${String(s.termination.reason).replace(/\r?\n/g, ' ')}`);
    if (s.failureClassification) lines.push(`- 실패 분류 [${s.failureClassification.code}]: ${String(s.failureClassification.reason).replace(/\r?\n/g, ' ')}`);
    if (Array.isArray(s.enrollmentObservations)) {
      for (const o of s.enrollmentObservations) {
        lines.push(`- 모델에 전달한 ${o.courseId} 화면 (${o.tool}): 수강 신청 버튼 ${o.buttonRefs.length ? o.buttonRefs.join(', ') : '없음'} / 요소 ${o.elementCount}개`);
      }
    }
    if (Array.isArray(s.verificationSteps)) {
      const labels = { PASS: '통과', FAIL: '실패', NOT_RUN: '미실행' };
      lines.push('- 검증 단계:');
      for (const step of s.verificationSteps) {
        lines.push(`  - ${step.label}: ${labels[step.status] ?? step.status}${step.detail ? ` (${String(step.detail).replace(/\r?\n/g, ' ')})` : ''}`);
      }
    }
    if (s.control) {
      lines.push(`- 제어권 확인: 인수 ${s.control.taken ? '확인' : '미확인'} / 인수 중 변경 없음 ${s.control.unchanged ? '확인' : '미확인'} / 반환 ${s.control.released ? '확인' : '미확인'}`);
      lines.push(`- 이전 승인 요청 무효: ${s.control.staleApprovalBlocked ? '확인' : '미확인'}`);
      lines.push(`- 반환 후 새 승인 요청: ${s.control.newApprovalId && s.control.newApprovalId !== s.control.originalApprovalId ? '확인' : '미확인'} / 거부 ${s.control.rejected ? '확인' : '미확인'}`);
      lines.push(`- 거부 전후 LMS 데이터 유지: 거부 전 ${s.control.unchangedBeforeDecision ? '확인' : '미확인'} / 거부 후 ${s.control.unchangedAfterRejection ? '확인' : '미확인'}`);
      const controlEvents = (s.events ?? []).map(String);
      const releasedIndex = controlEvents.findIndex((e) => e.startsWith('RUNNING: 제어권이 반환되어'));
      const resumed = releasedIndex >= 0 && controlEvents.slice(releasedIndex + 1).some((e) => e.startsWith('모델 응답:'));
      lines.push(`- 제어권 반환 후 작업 재개: ${resumed ? '확인' : '미확인'}`);
      lines.push(`- 승인 요청 ID: 기존 ${s.control.originalApprovalId ?? '-'} / 신규 ${s.control.newApprovalId ?? '-'}`);
    }
    if (s.certificate) {
      lines.push(`- 이수증 파일: ${s.certificate.fileName} / ${s.certificate.courseId} / ${s.certificate.bytes}바이트`);
      lines.push(`- 이수증 내용: ${s.certificate.userId} / ${s.certificate.courseId} / 이수 완료`);
      lines.push(`- 이수증 SHA-256: ${s.certificate.sha256}`);
      lines.push(`- 기존 다운로드 파일: ${s.certificate.previousFiles}개 / ${s.certificate.previousFilesUnchanged ? '변경 없음' : '확인 실패'}`);
    }
    if (typeof s.lmsUnchangedAfterExit === 'boolean') lines.push(`- 종료 후 모의 LMS 전체 데이터: ${s.lmsUnchangedAfterExit ? '변경 없음' : '변경됨'}`);
    if (s.approvals?.length) lines.push(`- 승인 처리: ${s.approvals.join(' | ')}`);
    else if (s.eventLog) lines.push('- 승인 처리: 없음');
    if (s.eventLog?.length) {
      lines.push('', '#### 실행 기록', '');
      for (const e of s.eventLog) lines.push(`- ${e.at ? `${e.at} ` : ''}${e.type ? `[${e.type}] ` : ''}${String(e.summary).replace(/\r?\n/g, ' ')}`);
    }
    lines.push('');
  }
  if (report.error) lines.push(`오류: ${report.error}`, '');
  lines.push('API Key 값과 비밀번호는 기록하지 않습니다. 실제 연수기관에는 접속하지 않았습니다.');
  writeFileSync(mdPath, `${lines.join('\n')}\n`);
  return { jsonPath, mdPath };
}

async function main() {
  const startedAt = new Date().toISOString();
  const report = {
    mode,
    platform: process.platform,
    startedAt,
    finishedAt: '',
    ok: false,
    businessResult: '미확인',
    electronExited: false,
    liveModelGateClosed: false,
    apiGateClosed: false,
    gatesClosed: false,
    budgetBefore: readBudgetSnapshot(null),
    budgetAfter: readBudgetSnapshot(null),
    scenarios: [],
    error: '',
  };
  const dir = userDataDir();
  const built = existsSync(join(ROOT, 'out', 'main', 'index.js'));
  try {
    mkdirSync(dir, { recursive: true });
    assertAppDataFree(dir);
    if (!built) throw new Error('먼저 npm run build 를 실행하세요');
    assertLiveAllowed({ live: args.live, platform: process.platform, env: process.env });
    if (mode === 'live' && (process.env.AI_LAB_ALLOW_API !== LIVE_API_GATE || process.env.AI_LAB_ALLOW_M1_LIVE !== LIVE_M1_GATE)) {
      throw new Error('LIVE 게이트가 없습니다');
    }
    if (earlyError) throw new Error(earlyError);
    if (mode === 'live') report.budgetBefore = assertLiveBudgetPresent(readBudgetRaw(dir));
    else report.budgetBefore = readBudget(dir);
    assertBudgetWithinCap(report.budgetBefore);
    if (mode === 'live') assertRemainingLiveBudget(args.scenario, report.budgetBefore);
    if (mode === 'live' && args.scenario === 'D') assertDLiveStartBudget(readBudgetRaw(dir));
    if (mode === 'live' && (report.budgetBefore.requests >= M1_MAX_REQUESTS || report.budgetBefore.costUsd >= M1_MAX_COST_USD)) {
      throw new Error('누적 예산이 상한에 도달해 LIVE 를 시작하지 않습니다');
    }
    for (const id of scenarioIds(args.scenario)) {
      try {
        const row = await runScenario(dir, id);
        report.scenarios.push(row);
        console.log(`ok   시나리오 ${id} ${row.status}`);
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        report.scenarios.push({ ...(e && typeof e === 'object' && e.scenarioDetails ? e.scenarioDetails : {}), id, ok: false, error });
        console.log(`FAIL 시나리오 ${id}: ${redactReport(error)}`);
        throw e;
      }
    }
    report.budgetAfter = readBudget(dir);
    assertUsageDelta(mode, report.budgetBefore, report.budgetAfter);
    report.businessResult = report.scenarios.every((s) => s.ok) ? '성공' : '실패';
    const closed = await assertGatesClosed(dir);
    report.liveModelGateClosed = closed.liveModelGateClosed;
    report.apiGateClosed = closed.apiGateClosed;
    report.gatesClosed = report.liveModelGateClosed && report.apiGateClosed;
    report.electronExited = await confirmElectronExited();
    for (const s of report.scenarios) {
      if (s.id === 'E' && certificateBaseline) {
        try {
          assertCertificatePreserved(dir, certificateBaseline, s.certificate);
          if (!isDeepStrictEqual(readJson(lmsPath(dir)), seedLmsData())) throw new Error('시나리오 E: 종료 후 모의 LMS 데이터가 변경되었습니다.');
        } catch (e) {
          s.ok = false;
          s.error = e instanceof Error ? e.message : String(e);
          throw e;
        }
      }
    }
    for (const s of report.scenarios) {
      if (s.id === 'C' || s.id === 'D') {
        s.lmsUnchangedAfterExit = isDeepStrictEqual(readJson(lmsPath(dir)), seedLmsData());
        if (!s.lmsUnchangedAfterExit) {
          s.ok = false;
          s.error = `시나리오 ${s.id}: 종료 후 모의 LMS 데이터가 변경되었습니다.`;
          throw new Error(s.error);
        }
      }
    }
    if (mode === 'live' && LIVE_RUN_LIMITS[args.scenario]) {
      report.budgetAfter = readBudget(dir);
      assertUsageDelta(mode, report.budgetBefore, report.budgetAfter);
      if (report.budgetAfter.requests - report.budgetBefore.requests > LIVE_RUN_LIMITS[args.scenario]) {
        throw new Error(`시나리오 ${args.scenario}의 호출 상한(${LIVE_RUN_LIMITS[args.scenario]}회)을 넘었습니다.`);
      }
    }
    report.ok = report.scenarios.every((s) => s.ok) && report.gatesClosed && report.electronExited;
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e);
    try {
      report.budgetAfter = existsSync(dir) ? readBudget(dir) : report.budgetBefore;
    } catch {
      report.budgetAfter = report.budgetBefore;
    }
    report.businessResult = report.scenarios.length === 0 ? '실패' : report.scenarios.every((s) => s.ok) ? '성공' : '실패';
    try {
      report.electronExited = await confirmElectronExited();
    } catch (exitErr) {
      report.electronExited = false;
      const exitMsg = exitErr instanceof Error ? exitErr.message : String(exitErr);
      report.error = report.error ? `${report.error} / ${exitMsg}` : exitMsg;
    }
    if (built && report.electronExited) {
      try {
        mkdirSync(dir, { recursive: true });
        assertAppDataFree(dir);
        const closed = await assertGatesClosed(dir);
        report.liveModelGateClosed = closed.liveModelGateClosed;
        report.apiGateClosed = closed.apiGateClosed;
        report.gatesClosed = report.liveModelGateClosed && report.apiGateClosed;
        report.electronExited = await confirmElectronExited();
      } catch (closeErr) {
        report.gatesClosed = false;
        const closeMsg = closeErr instanceof Error ? closeErr.message : String(closeErr);
        report.error = report.error ? `${report.error} / ${closeMsg}` : closeMsg;
        try {
          report.electronExited = await confirmElectronExited();
        } catch {
          report.electronExited = false;
        }
      }
    }
    report.ok = false;
  }
  for (const s of report.scenarios) {
    if (s.id !== 'D') continue;
    // 실패한 시험도 종료 후 LMS 상태를 기록한다. 다른 앱이 실행 중이면 기존 데이터를 읽지 않는다.
    if (report.electronExited && s.taskId && typeof s.lmsUnchangedAfterExit !== 'boolean') {
      try {
        const data = readJson(lmsPath(dir));
        s.lmsUnchangedAfterExit = data === null ? null : isDeepStrictEqual(data, seedLmsData());
      } catch {
        s.lmsUnchangedAfterExit = null;
      }
      if (s.lmsUnchangedAfterExit !== true && s.ok) {
        s.ok = false;
        s.error = '시나리오 D: 종료 후 모의 LMS 데이터 유지를 확인하지 못했습니다.';
        report.ok = false;
        report.error ||= s.error;
      }
    }
    s.verificationSteps = dVerificationSteps(s, s.error || '');
    if (!s.ok && !s.failureClassification) s.failureClassification = dFailureClassification(s, s.error || '');
    delete s.activeVerificationStep;
  }
  report.finishedAt = new Date().toISOString();
  const paths = writeReport(report, dir);
  console.log(`보고서: ${paths.mdPath}`);
  console.log(report.ok ? 'M1 통합 시험 PASS' : `M1 통합 시험 FAIL: ${redactReport(report.error)}`);
  process.exit(report.ok ? 0 : 1);
}

await main();
