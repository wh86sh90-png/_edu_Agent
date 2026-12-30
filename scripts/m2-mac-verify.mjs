// M2-1 MacBook 자동 검증. 가상 계정과 모의 기관만 사용한다.
// 한 명령: npm run m2:mac-verify
// 실제 연수기관 접속, 유료 API 호출, M1 예산·키 초기화는 하지 않는다.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  connectPage,
  createUi,
  isLocalUrl,
  launchElectron,
  schoolRow,
  sleep,
  stopElectron,
  waitForPage,
} from './m2-cdp.mjs';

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
  if (process.env.M2_MAC_VERIFY_INNER === '1') return;
  if (process.env.DISPLAY) return;
  const inner = spawnSync('xvfb-run', ['-a', process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, M2_MAC_VERIFY_INNER: '1' },
  });
  process.exit(inner.status ?? 1);
}

maybeXvfb();

const failures = [];
const check = (name, cond) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) failures.push(name);
};

if (!skipBuild) {
  console.log('빌드 중...');
  const built = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (built.status !== 0) {
    console.log('FAIL 빌드');
    process.exit(1);
  }
}

const realDir = realUserDataDir();
const m1BudgetPath = join(realDir, 'lab', 'api-budget.m1-openai.json');
const preserveDir = mkdtempSync(join(tmpdir(), 'm2-mac-preserve-'));
const isolatedDir = mkdtempSync(join(tmpdir(), 'm2-mac-verify-'));
const shotDir = process.env.M2_MAC_VERIFY_SHOTS || '';
if (shotDir) mkdirSync(shotDir, { recursive: true });

const m1BudgetBefore = existsSync(m1BudgetPath) ? readFileSync(m1BudgetPath) : null;
if (m1BudgetBefore) copyFileSync(m1BudgetPath, join(preserveDir, 'api-budget.m1-openai.json'));
const keysBefore = snapshotTree(join(realDir, 'api-credentials'));
const resultsBefore = snapshotTree(join(realDir, 'results'));
const agentBefore = snapshotTree(join(realDir, 'agent'));
const lmsBefore = snapshotTree(join(realDir, 'mock-lms'));

console.log(`격리 M2 데이터: ${isolatedDir}`);
console.log(m1BudgetBefore ? '실제 사용자 데이터의 M1 예산 파일을 복사해 비교합니다.' : '실제 사용자 데이터에 M1 예산 파일이 없어 비교를 건너뜁니다.');

async function withApp(run) {
  const port = 9600 + Math.floor(Math.random() * 80);
  const child = launchElectron(isolatedDir, port);
  try {
    const session = await connectPage(await waitForPage(port));
    const ui = createUi(session);
    await sleep(1500);
    await run(session, ui);
    const resources = (await session.evaluate(`performance.getEntriesByType('resource').map((e) => e.name)`)) ?? [];
    const external = [...session.networkUrls, ...resources].filter((url) => !isLocalUrl(url));
    check('외부 네트워크 요청 0건', external.length === 0);
    if (external.length) console.log(`외부 요청: ${external.slice(0, 8).join(', ')}`);
    const env = await ui.env();
    check('M2 실제 호출 잠금', env.ok && env.value.liveAllowed === false);
    check('M2 예산 사용 0', env.ok && env.value.budget.requests === 0 && env.value.budget.costUsd === 0);
    session.close();
  } finally {
    await stopElectron(child);
    await sleep(400);
  }
}

try {
  await withApp(async (session, ui) => {
    const text0 = await session.evaluate('document.body.innerText');
    check('M2 패널 표시', text0.includes('M2-1 필수교육 관리'));
    check('가상 계정 안내', text0.includes('가상 계정'));
    const env = await ui.env();
    check('M2 게이트 잠금과 예산 상한', env.ok && env.value.liveAllowed === false && env.value.budget.requests === 0 && env.value.budget.maxRequests === 120);

    await ui.login('admin', 'mock-admin-pass');
    let text = await ui.waitFor('조직별 현황');
    check('모의 관리자 로그인', text.includes('가상 관리자') && text.includes('개인정보 보호 교육'));
    check('모의 기관 두 곳', text.includes('DJ-PRIV-01') && text.includes('OT-PRIV-01') && text.includes('실제 자동화 비활성'));
    await ui.shot(shotDir, 'm2_admin_overview.png');

    await ui.fill('요구시간', '3');
    await ui.click('기한·시간·대상 저장');
    text = await ui.waitFor('요구 3시간');
    check('요구시간 3시간 저장', text.includes('요구 3시간'));

    await ui.logout();
    await ui.login('learner1', 'mock-learner-pass');
    text = await ui.waitFor('가상 교원 1');
    check('모의 사용자 로그인', text.includes('가상 교원 1') && text.includes('미신청') && text.includes('미확인'));

    await ui.click('모의 신청');
    text = await ui.waitFor('신청 대기');
    check('모의 신청', text.includes('신청 대기'));
    await ui.click('모의 진도 0% 반영');
    text = await ui.waitFor('신청 완료');
    check('모의 진도 반영', text.includes('0%') && text.includes('신청 완료') && text.includes('mock'));
    await ui.click('모의 이수 반영');
    text = await ui.waitFor('과정 이수');
    await ui.click('이수증 등록');
    text = await ui.waitFor('등록');
    let mine = await ui.topic2026();
    check('요구시간 미달 과정은 미충족', mine?.courseCompletionStatus === 'completed' && mine?.completionStatus === 'not_completed' && text.includes('미충족'));
    await ui.shot(shotDir, 'm2_learner_hours_shortfall.png');

    await ui.logout();
    await ui.login('admin', 'mock-admin-pass');
    await ui.waitFor('조직별 현황');
    let summary = await ui.orgSummary(2026);
    let school = schoolRow(summary);
    check('요구시간 미달 시 조직 이수 0', school?.completed === 0);
    await ui.click('asg-1 검증');
    text = await ui.waitFor('검증');
    check('요구시간 미달 상태에서도 이수증 검증', text.includes('검증'));

    await ui.fill('요구시간', '2');
    await ui.click('기한·시간·대상 저장');
    text = await ui.waitFor('요구 2시간');
    check('요구시간 2시간 복원', text.includes('요구 2시간'));
    summary = await ui.orgSummary(2026);
    school = schoolRow(summary);
    check('요구시간 충족 후 조직 이수 1', school?.completed === 1);

    await ui.logout();
    await ui.login('learner1', 'mock-learner-pass');
    await ui.waitFor('가상 교원 1');
    mine = await ui.topic2026();
    check('요구시간 충족', mine?.completionStatus === 'completed' && mine?.requiredHours === 2);
    await ui.click('학습 지원 전환');
    text = await ui.waitFor('학습 지원: 활성화');
    check('학습 지원 활성화', text.includes('학습 지원: 활성화'));
    await ui.click('학습 지원 요청');
    text = await ui.waitFor('모델 호출을 실행하지 않습니다');
    check('학습 지원 모델 호출 차단', text.includes('모델 호출을 실행하지 않습니다'));

    await ui.logout();
    await ui.login('admin', 'mock-admin-pass');
    await ui.waitFor('asg-1 제출');
    await ui.click('asg-1 제출');
    text = await ui.waitFor('제출 완료');
    check('이수증 제출과 주제 제출', text.includes('제출 완료'));
    summary = await ui.orgSummary(2026);
    school = schoolRow(summary);
    const admin = await session.evaluate(`window.m2Lab.admin(${JSON.stringify((await ui.sessionView()).value.sessionId)})`);
    const learnerRow = admin.ok ? admin.value.records.find((row) => row.assignmentId === 'asg-1') : undefined;
    check(
      '조직 집계가 주제 충족·제출과 일치',
      school?.completed === 1 &&
        school?.submitted === 1 &&
        learnerRow?.completionStatus === 'completed' &&
        learnerRow?.topicSubmissionStatus === 'submitted',
    );
    await ui.shot(shotDir, 'm2_admin_certificate_submit.png');

    await ui.logout();
    await ui.login('learner1', 'mock-learner-pass');
    await ui.waitFor('가상 교원 1');
    await ui.click('다른 인정 과정으로 전환');
    text = await ui.waitFor('개인정보 보호 공통과정');
    mine = await ui.topic2026();
    check(
      '과정 전환 후 주제 제출 유지',
      mine?.topicSubmissionStatus === 'submitted' &&
        mine?.certificateStatus === 'not_registered' &&
        mine?.submissionEvidenceCourseId === 'course-danjae-privacy-2026' &&
        text.includes('제출 완료') &&
        text.includes('미등록'),
    );
    await ui.shot(shotDir, 'm2_learner_course_switch.png');

    await ui.logout();
    await ui.login('learner2', 'mock-learner-pass');
    await ui.waitFor('가상 직원 2');
    const other = await ui.sessionView();
    const blocked = await session.evaluate(
      `window.m2Lab.certificate(${JSON.stringify(other.value.sessionId)}, 'asg-1', 'register')`,
    );
    check('다른 사용자 현황 수정 거부', blocked?.ok === false);

    await ui.logout();
    await ui.login('admin', 'mock-admin-pass');
    await ui.waitFor('필수교육 등록');
    await ui.click('필수교육 등록');
    text = await ui.waitFor('2027');
    check('2027 필수교육 등록', text.includes('2027'));
    await ui.fill('집계 연도', '2026');
    await sleep(400);
    const year2026 = schoolRow(await ui.orgSummary(2026));
    await ui.fill('집계 연도', '2027');
    await sleep(400);
    const year2027 = schoolRow(await ui.orgSummary(2027));
    check('교육연도 필터 2026 유지', year2026?.completed === 1 && year2026?.submitted === 1);
    check('교육연도 필터 2027 분리', year2027?.completed === 0 && year2027?.submitted === 0 && (year2027?.assigned ?? 0) >= 1);
    const yearUi = await ui.panelText();
    check('집계 연도 화면 반영', yearUi.includes('집계 연도'));
  });

  await withApp(async (_session, ui) => {
    await ui.login('learner1', 'mock-learner-pass');
    await ui.waitFor('가상 교원 1');
    const mine = await ui.topic2026();
    const text = await ui.panelText();
    check(
      '재실행 후 이수·진도·제출 유지',
      mine?.completionStatus === 'completed' &&
        mine?.topicSubmissionStatus === 'submitted' &&
        mine?.certificateStatus === 'not_registered' &&
        mine?.submissionEvidenceCourseId === 'course-danjae-privacy-2026' &&
        text.includes('제출 완료'),
    );
    await ui.shot(shotDir, 'm2_learner_restart.png');
  });
} catch (e) {
  failures.push(`예외: ${e.message}`);
  console.log(`FAIL ${e.message}`);
}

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
check('격리 저장소에 스키마 3 데이터', existsSync(join(isolatedDir, 'm2', 'education.json')));
if (existsSync(join(isolatedDir, 'm2', 'education.json'))) {
  const saved = JSON.parse(readFileSync(join(isolatedDir, 'm2', 'education.json'), 'utf8'));
  check('스키마 버전 3 유지', saved.schemaVersion === 3);
}

if (failures.length) {
  console.log(`실패 ${failures.length}건`);
  process.exit(1);
}
console.log('M2-1 Mac 자동 검증 통과');
console.log('병합 승인은 사용자가 MacBook에서 이 명령을 실행하고 결과를 보고한 뒤에만 요청한다.');
process.exit(0);
