// Electron 스모크 테스트: 빌드된 앱을 띄워 CDP 로 renderer 를 검사한다.
// 사용: xvfb-run -a node scripts/smoke.mjs [screenshot.png]   (사전에 npm run build)
// 실제 계정 연동은 시도하지 않는다. 게이트가 닫힌 상태의 동작만 확인한다.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const port = 9400 + Math.floor(Math.random() * 100);
const userDataDir = mkdtempSync(join(tmpdir(), 'lab-smoke-'));
const child = spawn(electronPath, ['.', '--no-sandbox', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`], {
  stdio: 'ignore',
  env: { ...process.env, AI_LAB_ALLOW_LIVE: '' },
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
    return r.result?.result?.value;
  };

  await sleep(1500);
  const text = await evaluate('document.body.innerText');
  check('잠금 배너 표시', text.includes('실제 계정 연동 잠금'));
  check('적격성 표 표시(기관용 배포 열)', text.includes('기관용 배포') && text.includes('WRITTEN_CONFIRMATION_REQUIRED'));
  check('검증 항목 10개 NOT_TESTED 표시', (text.match(/NOT_TESTED/g) ?? []).length >= 10);
  check('로그인 버튼 비활성', await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('로그인')).disabled`));
  check('preload API 노출(lab)', (await evaluate('Object.keys(window.lab).sort().join()')) === 'env,results,run,selectModel,session,signIn,signOut');
  check('renderer 에 node/require 없음', (await evaluate('typeof require + typeof process')) === 'undefinedundefined');
  const env = await evaluate('window.lab.env()');
  check('live 게이트 닫힘', env.liveAllowed === false);
  const signIn = await evaluate('window.lab.signIn()');
  check('게이트 닫힘 시 signIn 차단', signIn.ok === false && signIn.error.includes('잠겨'));
  const run = await evaluate("window.lab.run('text')");
  check('게이트 닫힘 시 추론 차단', run.ok === false);
  check('추론 호출 사용/남은 횟수 표시', text.includes('사용 0 / 상한 5 · 남은 5회'));
  check('모델 선택 전 안내 표시', text.includes('모델을 직접 선택하기 전에는 추론이 차단됩니다'));
  check('변형 B 버튼 비활성', await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('6B')).disabled`));
  check('초기 카운터 0/5, 확장 없음', env.inference.used === 0 && env.inference.limit === 5 && env.inference.extended === false && env.inference.readable === true);
  const pick = await evaluate("window.lab.selectModel('not-listed')");
  check('목록 조회 전 모델 선택 거부', pick.ok === false);
  const runB = await evaluate("window.lab.run('tools_b')");
  check('게이트 닫힘 시 변형 B 차단', runB.ok === false);
  const bad = await evaluate("window.lab.run('../../etc/passwd')");
  check('알 수 없는 run 종류 거부', bad.ok === false);
  const results = await evaluate('window.lab.results()');
  check('결과 10행, 전부 NOT_TESTED', results.length === 10 && results.every((r) => r.status === 'NOT_TESTED'));
  const shot = process.argv[2];
  if (shot) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(shot, Buffer.from(r.result.data, 'base64'));
  }
  ws.close();
} catch (e) {
  failures.push(`예외: ${e.message}`);
  console.log(`FAIL ${e.message}`);
} finally {
  child.kill();
}
process.exit(failures.length ? 1 : 0);
