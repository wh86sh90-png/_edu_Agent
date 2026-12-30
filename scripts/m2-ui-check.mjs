// M2-1 검증 화면 확인. 가상 계정과 모의 기관만 사용한다.
// 사용: xvfb-run -a node scripts/m2-ui-check.mjs [screenshot-dir]
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectPage,
  createUi,
  launchElectron,
  sleep,
  stopElectron,
  waitForPage,
} from './m2-cdp.mjs';

const port = 9500 + Math.floor(Math.random() * 80);
const userDataDir = process.env.M2_USER_DATA_DIR || mkdtempSync(join(tmpdir(), 'm2-ui-'));
const shotDir = process.argv[2];
const child = launchElectron(userDataDir, port);

const failures = [];
const check = (name, cond) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) failures.push(name);
};

try {
  const session = await connectPage(await waitForPage(port));
  const ui = createUi(session);
  await sleep(1500);
  const text0 = await session.evaluate('document.body.innerText');
  check('M2 패널 표시', text0.includes('M2-1 필수교육 관리'));
  check('M2 실제 호출 잠금', text0.includes('실제 호출 잠금'));
  check('preload에 발송 함수 없음', !(await session.evaluate('Object.keys(window.m2Lab).some((k) => /send|mail|live/i.test(k))')));
  const env = await ui.env();
  check('M2 게이트 잠금과 예산 0', env.ok && env.value.liveAllowed === false && env.value.budget.requests === 0 && env.value.budget.maxRequests === 120);

  await ui.login('admin', 'mock-admin-pass');
  let text = await ui.waitFor('조직별 현황');
  check('관리자 화면', text.includes('가상 관리자') && text.includes('개인정보 보호 교육') && text.includes('조직별 현황'));
  check('인정 과정 두 기관', text.includes('DJ-PRIV-01') && text.includes('OT-PRIV-01'));
  check('실제 자동화 비활성', text.includes('실제 자동화 비활성'));
  await ui.shot(shotDir, 'm2_admin_overview.png');
  await ui.shot(shotDir, 'm2_admin_org_summary.png', '.m2-panel h3:last-of-type');

  await ui.fill('이수기한', '2026-11-30');
  await ui.click('기한·시간·대상 저장');
  text = await ui.waitFor('필수교육 기준 변경');
  check('기한 변경과 이력', text.includes('이수기한 2026-11-30') && text.includes('필수교육 기준 변경'));
  await ui.shot(shotDir, 'm2_admin_deadline_history.png');

  await ui.logout();
  await ui.login('learner1', 'mock-learner-pass');
  text = await ui.waitFor('가상 교원 1');
  check('사용자 목록과 진도 미확인', text.includes('가상 교원 1') && text.includes('미확인') && text.includes('미신청'));
  check('학습 지원 기본 비활성화', text.includes('학습 지원: 비활성화'));
  await ui.shot(shotDir, 'm2_learner_unconfirmed.png');

  await ui.click('모의 신청');
  text = await ui.waitFor('신청 대기');
  check('신청 대기', text.includes('신청 대기'));
  await ui.click('모의 진도 0% 반영');
  text = await ui.waitFor('신청 완료');
  check('확인된 진도 0%', text.includes('0%') && text.includes('신청 완료') && text.includes('mock'));
  await ui.shot(shotDir, 'm2_learner_progress_zero.png');

  await ui.click('모의 이수 반영');
  await ui.waitFor('이수 완료');
  await ui.click('이수증 등록');
  text = await ui.waitFor('등록');
  check('이수 완료와 이수증 등록', text.includes('충족') && text.includes('등록') && text.includes('미제출'));
  await ui.click('학습 지원 전환');
  text = await ui.waitFor('학습 지원: 활성화');
  check('학습 지원 활성화', text.includes('학습 지원: 활성화'));
  await ui.click('학습 지원 요청');
  text = await ui.waitFor('모델 호출을 실행하지 않습니다');
  check('학습 지원 모델 호출 차단', text.includes('모델 호출을 실행하지 않습니다'));
  await ui.shot(shotDir, 'm2_learner_completed_certificate.png');

  await ui.logout();
  await ui.login('admin', 'mock-admin-pass');
  text = await ui.waitFor('asg-1 검증');
  await ui.click('asg-1 검증');
  text = await ui.waitFor('검증');
  await ui.click('asg-1 제출');
  text = await ui.waitFor('제출');
  check('관리자 이수증 검증과 제출', text.includes('제출 완료'));
  await ui.shot(shotDir, 'm2_admin_certificate_submit.png', '.m2-panel h3:last-of-type');
  await ui.logout();
  await ui.login('learner1', 'mock-learner-pass');
  await ui.waitFor('가상 교원 1');
  await ui.click('다른 인정 과정으로 전환');
  text = await ui.waitFor('개인정보 보호 공통과정');
  check('과정 전환 후 주제 제출 유지', text.includes('제출 완료') && text.includes('미등록'));
  await ui.shot(shotDir, 'm2_learner_course_switch.png');

  const current = await ui.sessionView();
  const mine = await ui.myTopics();
  check('본인 현황만 조회', current.ok && mine.ok && mine.value.length >= 1 && mine.value.every((row) => row.title));
  session.close();
} catch (e) {
  failures.push(`예외: ${e.message}`);
  console.log(`FAIL ${e.message}`);
} finally {
  await stopElectron(child);
}
process.exit(failures.length ? 1 : 0);
