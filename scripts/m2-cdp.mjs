// M2 Electron CDP 헬퍼. 가상 계정 검증 스크립트가 공유한다.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const electronPath = require('electron');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function launchElectron(userDataDir, port, extraEnv = {}) {
  const args = ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`];
  if (process.platform !== 'darwin') args.splice(1, 0, '--no-sandbox');
  return spawn(electronPath, args, {
    stdio: 'ignore',
    env: { ...process.env, AI_LAB_ALLOW_LIVE: '', AI_LAB_ALLOW_API: '', AI_LAB_ALLOW_M1: '', AI_LAB_ALLOW_M1_LIVE: '', AI_LAB_ALLOW_M2_LIVE: '', AI_LAB_ALLOW_M2_SCENARIO: '', ...extraEnv },
  });
}

export async function waitForPage(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.startsWith('file://'));
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* 아직 기동 중 */
    }
    await sleep(500);
  }
  throw new Error('renderer 페이지를 찾지 못했습니다');
}

export function isLocalUrl(url) {
  if (!url) return true;
  if (/^(file|data|blob|chrome|devtools|about|chrome-extension):/i.test(url)) return true;
  try {
    const parsed = new URL(url);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return true;
  }
}

export async function connectPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('CDP 연결 실패'));
  });
  let id = 0;
  const pending = new Map();
  const networkUrls = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Network.requestWillBeSent') {
      const url = d.params?.request?.url;
      if (url) networkUrls.push(url);
    }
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
  await send('Network.enable');
  await send('Page.enable');
  await send('Runtime.enable');
  return {
    ws,
    send,
    evaluate,
    networkUrls,
    close() {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    },
  };
}

export async function stopElectron(child) {
  if (!child) return true;
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  child.kill();
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(4000),
  ]);
  if (exited()) return true;
  child.kill('SIGKILL');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(4000),
  ]);
  return exited();
}

export function createUi(session) {
  const { evaluate, send } = session;
  const fill = async (label, value) => {
    await evaluate(`(() => {
      const el = document.querySelector('[aria-label="${label}"]');
      if (!el) throw new Error('입력란 없음: ${label}');
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))});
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
    for (let i = 0; i < 25; i += 1) {
      const text = await panelText();
      if (text.includes(snippet)) return text;
      await sleep(200);
    }
    return panelText();
  };
  const login = async (loginId, password) => {
    await waitFor('M2 로그인');
    await fill('M2 로그인 아이디', loginId);
    await fill('M2 비밀번호', password);
    await click('M2 로그인');
  };
  const logout = async () => {
    await click('M2 로그아웃');
    await waitFor('M2 로그인');
  };
  const sessionView = async () => evaluate('window.m2Lab.session()');
  const myTopics = async () => {
    const current = await sessionView();
    if (!current?.ok) throw new Error('세션이 없습니다');
    return evaluate(`window.m2Lab.myTopics(${JSON.stringify(current.value.sessionId)})`);
  };
  const orgSummary = async (year) => {
    const current = await sessionView();
    if (!current?.ok) throw new Error('세션이 없습니다');
    return evaluate(`window.m2Lab.orgSummary(${JSON.stringify(current.value.sessionId)}, ${Number(year)})`);
  };
  const env = async () => evaluate('window.m2Lab.env()');
  const topic2026 = async () => {
    const mine = await myTopics();
    if (!mine?.ok) throw new Error(mine?.error ?? '현황 조회 실패');
    return mine.value.find((row) => row.educationYear === 2026) ?? mine.value[0];
  };
  const shot = async (shotDir, name, selector = '.m2-panel') => {
    if (!shotDir) return;
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    mkdirSync(shotDir, { recursive: true });
    await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView()`);
    await sleep(200);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shotDir, name), Buffer.from(r.result.data, 'base64'));
  };
  return { fill, click, panelText, waitFor, login, logout, sessionView, myTopics, orgSummary, env, topic2026, shot, evaluate };
}

export function schoolRow(summary, organizationId = 'org-school-a') {
  return summary?.ok ? summary.value.find((row) => row.organizationId === organizationId) : undefined;
}
