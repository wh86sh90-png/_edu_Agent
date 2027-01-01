// CI와 로컬에서 사용자 스크립트 경로를 검증한다. 실제 OpenAI와 실제 기관은 쓰지 않는다.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(new URL('.', import.meta.url).pathname, '..');
if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) {
  console.error('먼저 npm run build 를 실행하세요');
  process.exit(1);
}

function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(ROOT, 'scripts', 'm2-live-integration.mjs'), ...args], {
      cwd: ROOT,
      env: { ...process.env, AI_LAB_ALLOW_API: '', AI_LAB_ALLOW_M2_LIVE: '', AI_LAB_ALLOW_M2_SCENARIO: '', ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('exit', (status) => resolve({ status, stdout, stderr }));
  });
}

const mockOut = mkdtempSync(join(tmpdir(), 'm2-script-mock-'));
for (const scenario of ['L1', 'L2', 'L3', 'L4']) {
  const result = await run([`--scenario=${scenario}`, `--out=${mockOut}`]);
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    throw new Error(`MOCK ${scenario} 스크립트 실행이 실패했습니다`);
  }
  const report = JSON.parse(readFileSync(join(mockOut, `${scenario}-mock.json`), 'utf8'));
  if (report.verdict !== 'PASS' || report.requests !== 0 || report.paidCalls !== 0) {
    throw new Error(`MOCK ${scenario} 판정 또는 유료 요청이 올바르지 않습니다`);
  }
  if (scenario === 'L3') {
    const lookup = (report.classroomLookups ?? [])[0];
    if (report.verificationKind !== 'mock-only' || report.liveL3Verification !== 'NOT TESTED' || report.mockL3Verification !== 'PASS') {
      throw new Error('MOCK L3 보고서가 LIVE 검증과 구분되지 않았습니다');
    }
    if (!lookup || lookup.courseId !== 'P-201' || lookup.progressPercent !== null || lookup.progressLabel !== '미확인' || lookup.source !== 'mock') {
      throw new Error('MOCK L3 보고서의 과정 ID·진도·표시·출처가 모의 기관 P-201 기대값과 다릅니다');
    }
  }
  if (report.electronExited !== true || report.gateClosedAfter !== true) {
    throw new Error(`MOCK ${scenario} 종료 확인이 빠졌습니다`);
  }
}

const liveRefuse = await run(['--live', '--scenario=L1', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-live-refuse-'))}`]);
if (liveRefuse.status === 0) throw new Error('리눅스 LIVE 가 거부되지 않았습니다');
if (!`${liveRefuse.stderr}${liveRefuse.stdout}`.includes('MacBook')) {
  throw new Error(`리눅스 LIVE 거부 사유가 다릅니다: ${liveRefuse.stderr}`);
}
const liveL2Refuse = await run(['--live', '--scenario=L2', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l2-linux-'))}`]);
if (liveL2Refuse.status === 0) throw new Error('리눅스 LIVE L2 가 거부되지 않았습니다');
if (!`${liveL2Refuse.stderr}${liveL2Refuse.stdout}`.includes('MacBook')) {
  throw new Error(`리눅스 LIVE L2 거부 사유가 다릅니다: ${liveL2Refuse.stderr}${liveL2Refuse.stdout}`);
}
const liveL3Refuse = await run(['--live', '--scenario=L3', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l3-linux-'))}`]);
if (liveL3Refuse.status === 0) throw new Error('리눅스 LIVE L3 가 거부되지 않았습니다');
if (!`${liveL3Refuse.stderr}${liveL3Refuse.stdout}`.includes('MacBook')) {
  throw new Error(`리눅스 LIVE L3 거부 사유가 다릅니다: ${liveL3Refuse.stderr}${liveL3Refuse.stdout}`);
}
const liveL4Refuse = await run(['--live', '--scenario=L4', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l4-linux-'))}`]);
if (liveL4Refuse.status === 0) throw new Error('LIVE L4 가 거부되지 않았습니다');
if (!`${liveL4Refuse.stderr}${liveL4Refuse.stdout}`.includes('L1·L2·L3')) {
  throw new Error(`LIVE L4 거부 사유가 다릅니다: ${liveL4Refuse.stderr}${liveL4Refuse.stdout}`);
}

let requests = 0;
const server = createServer((req, res) => {
  const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (key !== 'mock-key-000000000000000000') {
    res.writeHead(401);
    res.end('{}');
    return;
  }
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    requests += 1;
    const usage = { input_tokens: 40, output_tokens: 10 };
    const needTool = !raw.includes('function_call_output');
    if (needTool === false) {
      let input = [];
      try { input = JSON.parse(raw).input ?? []; } catch { /* 아래 검사에서 걸린다 */ }
      const calls = new Set(input.filter((row) => row?.type === 'function_call').map((row) => row.call_id));
      const outputs = input.filter((row) => row?.type === 'function_call_output').map((row) => row.call_id);
      if (outputs.some((id) => !calls.has(id))) {
        res.writeHead(400, { 'content-type': 'application/json', 'x-request-id': 'req_script_bad_call' });
        res.end(JSON.stringify({ error: { message: 'No matching function_call', code: 'invalid_function_call_linkage', param: 'input' } }));
        return;
      }
    }
    const userText = (() => {
      try {
        const input = JSON.parse(raw).input ?? [];
        const joined = input.filter((row) => row?.role === 'user').map((row) => (typeof row.content === 'string' ? row.content : '')).join('\n');
        const at = joined.lastIndexOf('사용자 요청:');
        return (at >= 0 ? joined.slice(at + '사용자 요청:'.length) : joined).trim();
      } catch {
        return raw;
      }
    })();
    const wantsSearch = /찾아|검색|인정\s*과정/.test(userText);
    const wantsProgress = /진도|학습방|수강\s*현황/.test(userText);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (needTool) {
      const item = wantsSearch
        ? { type: 'function_call', id: 'fc_1', call_id: `call_${requests}`, name: 'search_recognized_courses', arguments: JSON.stringify({ query: '개인정보 보호' }) }
        : wantsProgress
          ? { type: 'function_call', id: 'fc_1', call_id: `call_${requests}`, name: 'lookup_my_progress', arguments: '{}' }
          : { type: 'function_call', id: 'fc_1', call_id: `call_${requests}`, name: 'read_own_status', arguments: '{}' };
      res.end(`data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [item], usage } })}\n\n`);
      return;
    }
    const text = wantsSearch ? '인정 과정을 확인했습니다' : wantsProgress ? '학습방 진도를 확인했습니다' : '현황을 확인했습니다';
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }], usage } })}\n\n`);
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const settleOut = mkdtempSync(join(tmpdir(), 'm2-script-settle-'));
const liveLedgerDir = mkdtempSync(join(tmpdir(), 'm2-script-live-ledger-'));
const liveLedgerPath = join(liveLedgerDir, 'm2-live-run-ledger.json');
const settleEnv = {
  AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
  AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
  AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
  AI_LAB_M2_TEST_HARNESS: '1',
  AI_LAB_M2_LIVE_LEDGER_PATH: liveLedgerPath,
};
const settled = await run(
  ['--live', '--scenario=L1', `--out=${settleOut}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  settleEnv,
);
if (settled.status !== 0) {
  server.close();
  console.error(settled.stdout, settled.stderr);
  throw new Error('모의 응답 정산 스크립트가 실패했습니다');
}
const liveReport = JSON.parse(readFileSync(join(settleOut, 'L1-live.json'), 'utf8'));
if (liveReport.verdict !== 'PASS' || liveReport.requests < 1 || liveReport.costUsd <= 0 || liveReport.m2BudgetAccumulated !== true) {
  throw new Error('모의 응답 정산 또는 PASS 판정이 올바르지 않습니다');
}
if (liveReport.electronExited !== true || liveReport.gateClosedAfter !== true || liveReport.m1BudgetUnchanged !== true) {
  throw new Error('모의 응답 실행의 종료·게이트·M1 확인이 빠졌습니다');
}
if (requests < 1) throw new Error('모의 서버가 요청을 받지 않았습니다');
if (liveReport.budgetDelta?.matchesReport !== true) {
  throw new Error('종료 후 예산 파일과 보고서 누적값이 일치하지 않습니다');
}
const paidBeforeRerun = requests;
const otherOut = mkdtempSync(join(tmpdir(), 'm2-script-settle-rerun-'));
const rerun = await run(
  ['--live', '--scenario=L1', `--out=${otherOut}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  settleEnv,
);
if (rerun.status === 0) throw new Error('--out 을 바꾼 LIVE 재실행이 거부되지 않았습니다');
if (!`${rerun.stderr}${rerun.stdout}`.includes('다시 실행하지')) {
  throw new Error(`LIVE 재실행 거부 사유가 다릅니다: ${rerun.stderr}${rerun.stdout}`);
}
if (requests !== paidBeforeRerun) throw new Error('거부된 LIVE 재실행에서 모의 요청이 늘었습니다');
writeFileSync(`${liveLedgerPath}.lock`, '');
const concurrent = await run(
  ['--live', '--scenario=L1', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-lock-'))}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_LIVE_RERUN: 'USER_APPROVED_RERUN:L1' },
);
if (concurrent.status === 0) throw new Error('LIVE 동시 실행이 거부되지 않았습니다');
if (!`${concurrent.stderr}${concurrent.stdout}`.includes('이미 실행 중')) {
  throw new Error(`LIVE 동시 실행 거부 사유가 다릅니다: ${concurrent.stderr}${concurrent.stdout}`);
}
if (requests !== paidBeforeRerun) throw new Error('거부된 LIVE 동시 실행에서 모의 요청이 늘었습니다');
try { unlinkSync(`${liveLedgerPath}.lock`); } catch { /* 동시 실행 검사용 잠금을 해제한다 */ }
const l2NoPassLedger = mkdtempSync(join(tmpdir(), 'm2-script-l2-nopass-ledger-'));
const l2NoPass = await run(
  ['--live', '--scenario=L2', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l2-nopass-'))}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2', AI_LAB_M2_LIVE_LEDGER_PATH: join(l2NoPassLedger, 'm2-live-run-ledger.json') },
);
if (l2NoPass.status === 0) throw new Error('L1 PASS 없는 LIVE L2 가 거부되지 않았습니다');
if (!`${l2NoPass.stderr}${l2NoPass.stdout}`.includes('L1 PASS')) {
  throw new Error(`L1 PASS 없는 LIVE L2 거부 사유가 다릅니다: ${l2NoPass.stderr}${l2NoPass.stdout}`);
}
if (requests !== paidBeforeRerun) throw new Error('거부된 LIVE L2 에서 모의 요청이 늘었습니다');

writeFileSync(liveLedgerPath, `${JSON.stringify({ running: null, done: ['L1'], lastVerdict: { L1: 'PASS' } }, null, 2)}\n`);
const l2Out = mkdtempSync(join(tmpdir(), 'm2-script-l2-settle-'));
const l2Settled = await run(
  ['--live', '--scenario=L2', `--out=${l2Out}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2' },
);
if (l2Settled.status !== 0) {
  server.close();
  console.error(l2Settled.stdout, l2Settled.stderr);
  throw new Error('모의 응답 L2 정산 스크립트가 실패했습니다');
}
const l2Report = JSON.parse(readFileSync(join(l2Out, 'L2-live.json'), 'utf8'));
if (l2Report.verdict !== 'PASS' || l2Report.requests < 1 || !(l2Report.toolsUsed ?? []).includes('search_recognized_courses')) {
  throw new Error('모의 응답 L2 판정 또는 검색 도구가 올바르지 않습니다');
}
const paidAfterL2 = requests;
const l3NoPassLedger = mkdtempSync(join(tmpdir(), 'm2-script-l3-nopass-ledger-'));
writeFileSync(join(l3NoPassLedger, 'm2-live-run-ledger.json'), `${JSON.stringify({ running: null, done: ['L1'], lastVerdict: { L1: 'PASS' } }, null, 2)}\n`);
const l3NoPass = await run(
  ['--live', '--scenario=L3', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l3-nopass-'))}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3', AI_LAB_M2_LIVE_LEDGER_PATH: join(l3NoPassLedger, 'm2-live-run-ledger.json') },
);
if (l3NoPass.status === 0) throw new Error('L1+L2 PASS 없는 LIVE L3 가 거부되지 않았습니다');
if (!`${l3NoPass.stderr}${l3NoPass.stdout}`.includes('L1 PASS') || !`${l3NoPass.stderr}${l3NoPass.stdout}`.includes('L2 PASS')) {
  throw new Error(`L1+L2 PASS 없는 LIVE L3 거부 사유가 다릅니다: ${l3NoPass.stderr}${l3NoPass.stdout}`);
}
if (requests !== paidAfterL2) throw new Error('거부된 LIVE L3 에서 모의 요청이 늘었습니다');

writeFileSync(liveLedgerPath, `${JSON.stringify({ running: null, done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } }, null, 2)}\n`);
const l3Out = mkdtempSync(join(tmpdir(), 'm2-script-l3-settle-'));
const l3Settled = await run(
  ['--live', '--scenario=L3', `--out=${l3Out}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
);
if (l3Settled.status !== 0) {
  server.close();
  console.error(l3Settled.stdout, l3Settled.stderr);
  throw new Error('모의 응답 L3 정산 스크립트가 실패했습니다');
}
const l3Report = JSON.parse(readFileSync(join(l3Out, 'L3-live.json'), 'utf8'));
if (l3Report.verdict !== 'PASS' || l3Report.requests < 1 || !(l3Report.toolsUsed ?? []).includes('lookup_my_progress')) {
  throw new Error('모의 응답 L3 판정 또는 학습방 도구가 올바르지 않습니다');
}
const l3Lookup = (l3Report.classroomLookups ?? [])[0];
if (!l3Lookup || l3Lookup.courseId !== 'P-201' || l3Lookup.progressPercent !== null || l3Lookup.progressLabel !== '미확인' || l3Lookup.source !== 'mock') {
  throw new Error('모의 응답 L3 보고서의 학습방 진도가 모의 기관 P-201 기대값과 다릅니다');
}
const paidAfterL3 = requests;
const l4Live = await run(
  ['--live', '--scenario=L4', `--out=${mkdtempSync(join(tmpdir(), 'm2-script-l4-live-'))}`, `--test-mock-openai=http://127.0.0.1:${port}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L4' },
);
if (l4Live.status === 0) throw new Error('LIVE L4 가 거부되지 않았습니다');
if (!`${l4Live.stderr}${l4Live.stdout}`.includes('L1·L2·L3')) {
  throw new Error(`LIVE L4 거부 사유가 다릅니다: ${l4Live.stderr}${l4Live.stdout}`);
}
if (requests !== paidAfterL3) throw new Error('거부된 LIVE L4 에서 모의 요청이 늘었습니다');
server.close();

let unsettledRequests = 0;
const unsettledServer = createServer((req, res) => {
  const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (key !== 'mock-key-000000000000000000') {
    res.writeHead(401);
    res.end('{}');
    return;
  }
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    unsettledRequests += 1;
    const needTool = !raw.includes('function_call_output');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (needTool) {
      const item = { type: 'function_call', id: 'fc_1', call_id: `call_${unsettledRequests}`, name: 'search_recognized_courses', arguments: JSON.stringify({ query: '개인정보 보호' }) };
      res.end(`data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [item] } })}\n\n`);
      return;
    }
    const text = '인정 과정을 확인했습니다';
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] } })}\n\n`);
  });
});
await new Promise((resolve) => unsettledServer.listen(0, '127.0.0.1', resolve));
const unsettledPort = unsettledServer.address().port;
const unsettledLedgerDir = mkdtempSync(join(tmpdir(), 'm2-script-l2-unsettled-ledger-'));
const unsettledLedgerPath = join(unsettledLedgerDir, 'm2-live-run-ledger.json');
writeFileSync(unsettledLedgerPath, `${JSON.stringify({ running: null, done: ['L1'], lastVerdict: { L1: 'PASS' } }, null, 2)}\n`);
const unsettledOut = mkdtempSync(join(tmpdir(), 'm2-script-l2-unsettled-'));
const unsettledRun = await run(
  ['--live', '--scenario=L2', `--out=${unsettledOut}`, `--test-mock-openai=http://127.0.0.1:${unsettledPort}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2', AI_LAB_M2_LIVE_LEDGER_PATH: unsettledLedgerPath },
);
unsettledServer.close();
if (unsettledRun.status === 0) throw new Error('신규 미정산 예약이 있는 LIVE L2 가 PASS 했습니다');
const unsettledReport = JSON.parse(readFileSync(join(unsettledOut, 'L2-live.json'), 'utf8'));
if (unsettledReport.verdict === 'PASS' || !`${unsettledReport.evidenceSummary}${unsettledReport.failureReason}`.includes('미정산')) {
  throw new Error(`신규 미정산 예약 L2 판정이 올바르지 않습니다: ${unsettledReport.verdict} ${unsettledReport.evidenceSummary}`);
}

let l3UnsettledRequests = 0;
const l3UnsettledServer = createServer((req, res) => {
  const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (key !== 'mock-key-000000000000000000') {
    res.writeHead(401);
    res.end('{}');
    return;
  }
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    l3UnsettledRequests += 1;
    const needTool = !raw.includes('function_call_output');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (needTool) {
      const item = { type: 'function_call', id: 'fc_1', call_id: `call_${l3UnsettledRequests}`, name: 'lookup_my_progress', arguments: '{}' };
      res.end(`data: ${JSON.stringify({ type: 'response.output_item.done', item })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [item] } })}\n\n`);
      return;
    }
    const text = '학습방 진도를 확인했습니다';
    res.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] } })}\n\n`);
  });
});
await new Promise((resolve) => l3UnsettledServer.listen(0, '127.0.0.1', resolve));
const l3UnsettledPort = l3UnsettledServer.address().port;
const l3UnsettledLedgerDir = mkdtempSync(join(tmpdir(), 'm2-script-l3-unsettled-ledger-'));
const l3UnsettledLedgerPath = join(l3UnsettledLedgerDir, 'm2-live-run-ledger.json');
writeFileSync(l3UnsettledLedgerPath, `${JSON.stringify({ running: null, done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } }, null, 2)}\n`);
const l3UnsettledOut = mkdtempSync(join(tmpdir(), 'm2-script-l3-unsettled-'));
const l3UnsettledRun = await run(
  ['--live', '--scenario=L3', `--out=${l3UnsettledOut}`, `--test-mock-openai=http://127.0.0.1:${l3UnsettledPort}/v1`],
  { ...settleEnv, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3', AI_LAB_M2_LIVE_LEDGER_PATH: l3UnsettledLedgerPath },
);
l3UnsettledServer.close();
if (l3UnsettledRun.status === 0) throw new Error('신규 미정산 예약이 있는 LIVE L3 가 PASS 했습니다');
const l3UnsettledReport = JSON.parse(readFileSync(join(l3UnsettledOut, 'L3-live.json'), 'utf8'));
if (l3UnsettledReport.verdict === 'PASS' || !`${l3UnsettledReport.evidenceSummary}${l3UnsettledReport.failureReason}`.includes('미정산')) {
  throw new Error(`신규 미정산 예약 L3 판정이 올바르지 않습니다: ${l3UnsettledReport.verdict} ${l3UnsettledReport.evidenceSummary}`);
}
console.log('M2 LIVE 스크립트 경로 검증 통과');
