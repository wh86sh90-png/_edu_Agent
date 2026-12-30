// M2-3 앱 화면에서 모의 기관 브라우저 흐름을 확인한다.
// 사용: xvfb-run -a node scripts/m2-app-browser-check.mjs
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

const port = 9600 + Math.floor(Math.random() * 80);
const userDataDir = process.env.M2_USER_DATA_DIR || mkdtempSync(join(tmpdir(), 'm2-app-ui-'));
const child = launchElectron(userDataDir, port, {
  AI_LAB_M2_MOCK_BROWSER_LOGIN: '1',
});

const failures = [];
const check = (name, cond) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) failures.push(name);
};

try {
  const session = await connectPage(await waitForPage(port));
  const ui = createUi(session);
  await sleep(1500);
  const body = await session.evaluate('document.body.innerText');
  check('M2-1 패널 유지', body.includes('M2-1 필수교육 관리'));
  check('M2-3 패널 표시', body.includes('M2-3 연수기관 브라우저'));
  check('실제 기관 주소 안내', body.includes('실제 기관 주소는 열지 않습니다'));
  check('preload 브라우저 API', await session.evaluate('Boolean(window.m2Browser && window.m2Browser.launch && !window.m2Browser.password)'));

  await ui.login('learner1', 'mock-learner-pass');
  await ui.waitFor('M2-3 연수기관 브라우저');
  const clickBrowser = async (text) => {
    const ok = await session.evaluate(`(() => {
      const b = [...document.querySelectorAll('.m2-browser-panel button')].find((x) => x.textContent.includes(${JSON.stringify(text)}));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!ok) throw new Error(`브라우저 버튼을 찾지 못했습니다: ${text}`);
    await sleep(700);
  };
  const browserText = async () => session.evaluate('document.querySelector(".m2-browser-panel").innerText');
  const waitBrowser = async (snippet, tries = 40) => {
    for (let i = 0; i < tries; i += 1) {
      const text = await browserText();
      if (text.includes(snippet)) return text;
      await sleep(250);
    }
    return browserText();
  };

  await clickBrowser('과정 검색');
  let text = await waitBrowser('실패');
  check('로그인 전 검색 실패', text.includes('실패') && (text.includes('브라우저를 먼저') || text.includes('로그인 확인 전')));

  await clickBrowser('브라우저 실행');
  text = await waitBrowser('에이전트 제어', 50);
  check('브라우저 실행', text.includes('충청북도단재교육연수원') && text.includes('에이전트 제어'));

  await clickBrowser('로그인 화면 열기');
  text = await waitBrowser('사용자 제어');
  check('로그인 화면에서 사용자 제어', text.includes('사용자 제어'));

  await clickBrowser('모의 시험 로그인');
  text = await waitBrowser('로그인됨', 50);
  check('사용자 로그인 확인', text.includes('로그인됨') && text.includes('계정 연결 확인'));

  await clickBrowser('로그인 확인');
  text = await waitBrowser('로그인됨');
  check('로그인 확인 유지', text.includes('로그인됨'));

  await clickBrowser('과정 검색');
  text = await waitBrowser('개인정보 보호 연수', 50);
  check('과정 검색과 연결', text.includes('개인정보 보호 연수') && text.includes('모의 조회') && text.includes('조회 시각'));

  await clickBrowser('학습방·진도 조회');
  text = await waitBrowser('미확인', 50);
  check('학습방 진도 미확인', text.includes('미확인') && text.includes('모의 조회'));

  await clickBrowser('일시정지');
  text = await waitBrowser('일시정지');
  check('일시정지 표시', text.includes('일시정지'));
  await clickBrowser('과정 검색');
  text = await waitBrowser('일시정지되어');
  check('일시정지 중 조회 실패', text.includes('실패') && text.includes('일시정지'));

  await clickBrowser('재개');
  text = await waitBrowser('에이전트 제어');
  check('재개', text.includes('에이전트 제어'));

  await clickBrowser('제어권 인수');
  text = await waitBrowser('사용자 제어');
  check('제어권 인수', text.includes('사용자 제어'));
  await clickBrowser('학습방·진도 조회');
  text = await waitBrowser('제어권');
  check('제어권 인수 중 조회 실패', text.includes('실패') && text.includes('제어권'));

  await clickBrowser('제어권 반환');
  text = await waitBrowser('에이전트 제어');
  check('제어권 반환', text.includes('에이전트 제어'));

  await clickBrowser('중지');
  text = await waitBrowser('중지');
  check('중지', text.includes('중지'));

  const previousLookups = await browserText();
  check('이전 사용자 조회 기록 표시', previousLookups.includes('개인정보 보호 연수') && previousLookups.includes('미확인'));
  await ui.logout();
  await ui.waitFor('M2 로그인');
  text = await waitBrowser('로그인한 뒤');
  check('로그아웃 뒤 이전 조회 없음', !text.includes('개인정보 보호 연수') && !text.includes('미확인') && !text.includes('조회 기록'));

  await ui.login('learner2', 'mock-learner-pass');
  await ui.waitFor('M2-3 연수기관 브라우저');
  text = await waitBrowser('브라우저 실행', 50);
  const nextTable = await session.evaluate('document.querySelector(".m2-browser-panel table")?.innerText ?? ""');
  check('다음 사용자 화면에 이전 과정·진도·조회 없음', text.includes('조회 기록') && !nextTable.includes('개인정보 보호 연수') && !nextTable.includes('미확인') && !nextTable.includes('55%') && !text.includes('개인정보 보호 연수 →'));

  await clickBrowser('브라우저 실행');
  text = await waitBrowser('에이전트 제어', 50);
  check('다음 사용자 브라우저 실행', text.includes('충청북도단재교육연수원') && text.includes('에이전트 제어'));
  await clickBrowser('모의 시험 로그인');
  text = await waitBrowser('로그인됨', 50);
  check('다음 사용자 로그인 확인', text.includes('로그인됨') && text.includes('계정 연결 확인'));
  await clickBrowser('학습방·진도 조회');
  text = await waitBrowser('산업안전 연수', 50);
  check('다음 사용자 학습방', text.includes('산업안전 연수') && text.includes('55%') && !text.includes('개인정보 보호 연수'));

  await session.evaluate(`(() => {
    const el = document.querySelector('[aria-label="연수기관 선택"]');
    el.value = 'inst-other-mock';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await clickBrowser('브라우저 실행');
  text = await waitBrowser('가상 제2연수원', 50);
  check('기관 전환', text.includes('가상 제2연수원') && text.includes('로그인 필요'));
  await clickBrowser('과정 검색');
  text = await waitBrowser('로그인 확인 전');
  check('기관 전환 뒤 재로그인 필요', text.includes('실패') && text.includes('로그인 확인 전'));

  await ui.logout();
  await ui.login('learner1', 'mock-learner-pass');
  await ui.waitFor('M2-3 연수기관 브라우저');
  await session.evaluate(`(() => {
    const el = document.querySelector('[aria-label="연수기관 선택"]');
    el.value = 'inst-other-mock';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await clickBrowser('브라우저 실행');
  text = await waitBrowser('연결되어 있지 않습니다');
  check('미연결 계정 실패 사유', text.includes('실패') && text.includes('연결되어 있지 않습니다'));

  const lookups = await session.evaluate(`(async () => {
    const s = await window.m2Lab.session();
    return window.m2Browser.lookups(s.value.sessionId);
  })()`);
  check('조회 기록에 시각·출처·실패', lookups.ok && lookups.value.some((row) => row.checkedAt && row.source === 'mock') && lookups.value.some((row) => row.status === 'failed' && row.failureReason));
  check('실패 조회에 과정 결과 없음', lookups.ok && lookups.value.filter((row) => row.status === 'failed').every((row) => row.courses.length === 0 && row.myRoom.length === 0));
  const mine = await ui.myTopics();
  check('M2-1 현황 유지', mine.ok && mine.value.some((row) => row.title === '개인정보 보호 교육' && row.completionStatus === 'not_completed'));
  session.close();
} catch (e) {
  failures.push(`예외: ${e.message}`);
  console.log(`FAIL ${e.message}`);
} finally {
  await stopElectron(child);
}
if (failures.length) {
  console.log(`실패 ${failures.length}건`);
  process.exit(1);
}
console.log('M2-3 앱 브라우저 화면 검증 통과');
