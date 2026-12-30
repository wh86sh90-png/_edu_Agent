// M2-2 MacBook 통합 검증. 모의 기관과 가상 계정만 사용한다.
// 한 명령: npm run m2:mac-browser-verify
// 실제 연수기관 접속, 유료 API 호출, M1 예산·키 초기화는 하지 않는다.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skipBuild = process.argv.includes('--skip-build');

function realUserDataDir() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab');
  return join(homedir(), '.config', 'ai-provider-test-lab');
}

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function snapshotTree(dir) {
  if (!existsSync(dir)) return null;
  const out = {};
  const walk = (current, prefix) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, rel);
      else out[rel] = hashFile(full);
    }
  };
  walk(dir, '');
  return out;
}

function sameSnapshot(before, after) {
  return JSON.stringify(before) === JSON.stringify(after);
}

function maybeXvfb() {
  if (process.platform !== 'linux') return;
  if (process.env.M2_MAC_BROWSER_VERIFY_INNER === '1') return;
  if (process.env.DISPLAY) return;
  const inner = spawnSync('xvfb-run', ['-a', process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, M2_MAC_BROWSER_VERIFY_INNER: '1' },
  });
  process.exit(inner.status ?? 1);
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
  if (result.status !== 0) {
    console.log(`FAIL ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

maybeXvfb();

const failures = [];
const check = (name, cond) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) failures.push(name);
};

const realDir = realUserDataDir();
const m1BudgetPath = join(realDir, 'lab', 'api-budget.m1-openai.json');
const preserveDir = mkdtempSync(join(tmpdir(), 'm2-mac-browser-preserve-'));
const m1BudgetBefore = existsSync(m1BudgetPath) ? readFileSync(m1BudgetPath) : null;
if (m1BudgetBefore) copyFileSync(m1BudgetPath, join(preserveDir, 'api-budget.m1-openai.json'));
const keysBefore = snapshotTree(join(realDir, 'api-credentials'));
const resultsBefore = snapshotTree(join(realDir, 'results'));
const agentBefore = snapshotTree(join(realDir, 'agent'));
const lmsBefore = snapshotTree(join(realDir, 'mock-lms'));

if (!skipBuild) {
  console.log('빌드 중...');
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build']);
}

console.log('M2-2 모의 브라우저 검증...');
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'm2:browser-verify']);

console.log('M2-1 회귀 검증...');
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'm2:mac-verify', '--', '--skip-build']);

const m1BudgetAfter = existsSync(m1BudgetPath) ? readFileSync(m1BudgetPath) : null;
if (m1BudgetBefore) {
  check('M1 예산 파일 내용 동일', Boolean(m1BudgetAfter) && m1BudgetBefore.equals(m1BudgetAfter));
} else {
  check('M1 예산 파일이 새로 생기지 않음', m1BudgetAfter === null);
}
check('M1 API 키 저장소 동일', sameSnapshot(keysBefore, snapshotTree(join(realDir, 'api-credentials'))));
check('이전 검증 결과 동일', sameSnapshot(resultsBefore, snapshotTree(join(realDir, 'results'))));
check('M1 작업 이력 동일', sameSnapshot(agentBefore, snapshotTree(join(realDir, 'agent'))));
check('모의 LMS 이력 동일', sameSnapshot(lmsBefore, snapshotTree(join(realDir, 'mock-lms'))));

if (failures.length) {
  console.log(`실패 ${failures.length}건`);
  process.exit(1);
}
console.log('M2-2 Mac 통합 검증 통과');
console.log('실제 기관 접속, 유료 API, MacBook 화면 실측, Electron IPC 연결은 이 명령 범위 밖이다.');
process.exit(0);
