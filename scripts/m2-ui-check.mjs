// M2-1 검증 화면 확인. 가상 계정과 모의 기관만 사용한다.
// 사용: xvfb-run -a node scripts/m2-ui-check.mjs [screenshot-dir]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const port = 9500 + Math.floor(Math.random() * 80);
const userDataDir = mkdtempSync(join(tmpdir(), 'm2-ui-'));
const shotDir = process.argv[2];
if (shotDir) mkdirSync(shotDir, { recursive: true });
const child = spawn(electronPath, ['.', '--no-sandbox', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`], {
  stdio: 'ignore',
  env: { ...process.env, AI_LAB_ALLOW_LIVE: '', AI_LAB_ALLOW_API: '', AI_LAB_ALLOW_M1: '' },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, cond) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) failures.push(name);
};

async function pageWs() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const p = list.find((t) => t.type === 'page' && t.url.startsWith('file://'));
      if (p) return p.webSocketDebuggerUrl;
    } catch {
      /* 아직 기동 중 */
    }
    await sleep(500);
  }
  throw new Error('renderer 페이지를 찾지 못했습니다');
}

try {
  const ws = new WebSocket(await pageWs());
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) pending.get(d.id)(d);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      id += 1;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text ?? 'evaluate 실패');
    return r.result?.result?.value;
  };
  const shot = async (name, selector = '.m2-panel') => {
    if (!shotDir) return;
    await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView()`);
    await sleep(200);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shotDir, name), Buffer.from(r.result.data, 'base64'));
  };
  const fill = async (label, value) => {
    await evaluate(`(() => {
      const el = document.querySelector('[aria-label="${label}"]');
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };
  const click = async (text) => {
    const ok = await evaluate(`(() => {
      const b = [...document.querySelectorAll('.m2-panel button')].find((x) => x.textContent.includes(${JSON.stringify(text)}));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!ok) throw new Error(`버튼을 찾지 못했습니다: ${text}`);
    await sleep(400);
  };
  const panelText = async () => evaluate('document.querySelector(".m2-panel").innerText');
  const waitFor = async (snippet) => {
    for (let i = 0; i < 20; i += 1) {
      const text = await panelText();
      if (text.includes(snippet)) return text;
      await sleep(200);
    }
    return panelText();
  };

  await sleep(1500);
  const text0 = await evaluate('document.body.innerText');
  check('M2 패널 표시', text0.includes('M2-1 필수교육 관리'));
  check('M2 실제 호출 잠금', text0.includes('실제 호출 잠금'));
  check('preload에 발송 함수 없음', !(await evaluate('Object.keys(window.m2Lab).some((k) => /send|mail|live/i.test(k))')));
  const env = await evaluate('window.m2Lab.env()');
  check('M2 게이트 잠금과 예산 0', env.ok && env.value.liveAllowed === false && env.value.budget.requests === 0 && env.value.budget.maxRequests === 120);

  await fill('M2 로그인 아이디', 'admin');
  await fill('M2 비밀번호', 'mock-admin-pass');
  await click('M2 로그인');
  let text = await waitFor('조직별 현황');
  check('관리자 화면', text.includes('가상 관리자') && text.includes('개인정보 보호 교육') && text.includes('조직별 현황'));
  check('인정 과정 두 기관', text.includes('DJ-PRIV-01') && text.includes('OT-PRIV-01'));
  check('실제 자동화 비활성', text.includes('실제 자동화 비활성'));
  await shot('m2_admin_overview.png');
  await shot('m2_admin_org_summary.png', '.m2-panel h3:last-of-type');

  await fill('이수기한', '2026-11-30');
  await click('기한·시간·대상 저장');
  text = await waitFor('필수교육 기준 변경');
  check('기한 변경과 이력', text.includes('이수기한 2026-11-30') && text.includes('필수교육 기준 변경'));
  await shot('m2_admin_deadline_history.png');

  await click('M2 로그아웃');
  await waitFor('M2 로그인');
  await fill('M2 로그인 아이디', 'learner1');
  await fill('M2 비밀번호', 'mock-learner-pass');
  await click('M2 로그인');
  text = await waitFor('가상 교원 1');
  check('사용자 목록과 진도 미확인', text.includes('가상 교원 1') && text.includes('미확인') && text.includes('미신청'));
  check('학습 지원 기본 비활성화', text.includes('학습 지원: 비활성화'));
  await shot('m2_learner_unconfirmed.png');

  await click('모의 신청');
  text = await waitFor('신청 대기');
  check('신청 대기', text.includes('신청 대기'));
  await click('모의 진도 0% 반영');
  text = await waitFor('신청 완료');
  check('확인된 진도 0%', text.includes('0%') && text.includes('신청 완료') && text.includes('mock'));
  await shot('m2_learner_progress_zero.png');

  await click('모의 이수 반영');
  await waitFor('이수 완료');
  await click('이수증 등록');
  text = await waitFor('등록');
  check('이수 완료와 이수증 등록', text.includes('충족') && text.includes('등록') && text.includes('미제출'));
  await click('학습 지원 전환');
  text = await waitFor('학습 지원: 활성화');
  check('학습 지원 활성화', text.includes('학습 지원: 활성화'));
  await click('학습 지원 요청');
  text = await waitFor('모델 호출을 실행하지 않습니다');
  check('학습 지원 모델 호출 차단', text.includes('모델 호출을 실행하지 않습니다'));
  await shot('m2_learner_completed_certificate.png');

  await click('M2 로그아웃');
  await waitFor('M2 로그인');
  await fill('M2 로그인 아이디', 'admin');
  await fill('M2 비밀번호', 'mock-admin-pass');
  await click('M2 로그인');
  text = await waitFor('asg-1 검증');
  await click('asg-1 검증');
  text = await waitFor('검증');
  await click('asg-1 제출');
  text = await waitFor('제출');
  check('관리자 이수증 검증과 제출', text.includes('제출 완료'));
  await shot('m2_admin_certificate_submit.png', '.m2-panel h3:last-of-type');
  await click('M2 로그아웃');
  await waitFor('M2 로그인');
  await fill('M2 로그인 아이디', 'learner1');
  await fill('M2 비밀번호', 'mock-learner-pass');
  await click('M2 로그인');
  await waitFor('가상 교원 1');
  await click('다른 인정 과정으로 전환');
  text = await waitFor('개인정보 보호 공통과정');
  check('과정 전환 후 주제 제출 유지', text.includes('제출 완료') && text.includes('미등록'));
  await shot('m2_learner_course_switch.png');

  const session = await evaluate('window.m2Lab.session()');
  const mine = await evaluate(`window.m2Lab.myTopics(${JSON.stringify('SESSION')})`.replace('"SESSION"', JSON.stringify(session.value.sessionId)));
  check('본인 현황만 조회', session.ok && mine.ok && mine.value.length >= 1 && mine.value.every((row) => row.title));
  ws.close();
} catch (e) {
  failures.push(`예외: ${e.message}`);
  console.log(`FAIL ${e.message}`);
} finally {
  child.kill();
}
process.exit(failures.length ? 1 : 0);
