// M2-4 앱 화면에서 자연어 필수교육 조회를 확인한다.
// 사용: xvfb-run -a node scripts/m2-agent-check.mjs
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

const port = 9700 + Math.floor(Math.random() * 80);
const userDataDir = process.env.M2_USER_DATA_DIR || mkdtempSync(join(tmpdir(), 'm2-agent-ui-'));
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
  check('preload 자연어 API', await session.evaluate('Boolean(window.m2Agent && window.m2Agent.ask && window.m2Browser && window.m2Browser.search)'));

  await ui.login('learner1', 'mock-learner-pass');
  await ui.waitFor('자연어 조회');
  const body = await session.evaluate('document.body.innerText');
  check('M2-3 수동 조회 유지', body.includes('과정 검색') && body.includes('학습방·진도 조회'));
  check('자연어 조회 표시', body.includes('자연어 조회'));
  const clickBrowser = async (text) => {
    const ok = await session.evaluate(`(() => {
      const b = [...document.querySelectorAll('.m2-browser-panel button')].find((x) => x.textContent.includes(${JSON.stringify(text)}));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!ok) throw new Error(`버튼을 찾지 못했습니다: ${text}`);
    await sleep(400);
  };
  const setRequest = async (text) => {
    await session.evaluate(`(() => {
      const el = document.querySelector('[aria-label="자연어 필수교육 요청"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };
  const answerText = async () => session.evaluate('document.querySelector(".m2-agent-answer")?.innerText ?? ""');
  const waitAnswer = async (snippet, tries = 50) => {
    for (let i = 0; i < tries; i += 1) {
      const text = await answerText();
      if (text.includes(snippet)) return text;
      await sleep(250);
    }
    return answerText();
  };

  await setRequest('내 필수교육 어디까지 했나');
  await clickBrowser('자연어 조회');
  let text = await waitAnswer('개인정보 보호 교육');
  check('자연어 필수교육 확인', text.includes('개인정보 보호 교육') && text.includes('미확인'));

  await clickBrowser('브라우저 실행');
  await clickBrowser('로그인 화면 열기');
  await clickBrowser('모의 시험 로그인');
  await setRequest('개인정보 보호 인정 과정 찾아 줘');
  await clickBrowser('자연어 조회');
  text = await waitAnswer('개인정보 보호 연수');
  check('자연어 인정 과정 검색', text.includes('개인정보 보호 연수') && text.includes('연결'));

  await setRequest('학습방 진도 알려 줘');
  await clickBrowser('자연어 조회');
  text = await waitAnswer('참고 진도');
  check('자연어 진도 미확인', text.includes('미확인') && text.includes('공식 이수'));

  await setRequest('개인정보 과정 수강 신청해 줘');
  await clickBrowser('자연어 조회');
  text = await waitAnswer('읽기 전용');
  check('신청 요청 거부', text.includes('실패') && text.includes('읽기 전용') && text.includes('수강 신청'));

  await clickBrowser('과정 검색');
  await sleep(800);
  const manual = await session.evaluate('document.querySelector(".m2-browser-panel").innerText');
  check('수동 검색 유지', manual.includes('개인정보 보호 연수') && manual.includes('모의 조회'));

  await ui.logout();
  await ui.waitFor('M2 로그인');
  let after = '';
  for (let i = 0; i < 20; i += 1) {
    after = await session.evaluate('document.querySelector(".m2-browser-panel")?.innerText ?? ""');
    if (!after.includes('개인정보 보호 연수') && !after.includes('본인 현황')) break;
    await sleep(200);
  }
  check('로그아웃 뒤 자연어 결과 없음', !after.includes('개인정보 보호 연수') && !after.includes('본인 현황'));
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
console.log('M2-4 자연어 조회 화면 검증 통과');
