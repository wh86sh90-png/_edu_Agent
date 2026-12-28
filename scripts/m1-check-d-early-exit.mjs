// MOCK D의 조기 종료가 실패로 기록되고 안전하게 종료되는지 확인한다.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync(process.execPath, [join(root, 'scripts', 'm1-integration.mjs'), '--scenario=D', '--mock-d-early-exit'], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, AI_LAB_ALLOW_API: '', AI_LAB_ALLOW_M1_LIVE: '', AI_LAB_ALLOW_LIVE: '' },
  timeout: 180_000,
});
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
if (result.error) throw result.error;
assert.equal(result.status, 1, '조기 종료한 D는 실패로 끝나야 합니다.');
const match = /^보고서: (.+)\.md$/m.exec(result.stdout ?? '');
assert.ok(match, '실패 보고서가 없습니다.');
const report = JSON.parse(readFileSync(`${match[1]}.json`, 'utf8'));
const md = readFileSync(`${match[1]}.md`, 'utf8');
assert.equal(report.mode, 'mock');
assert.equal(report.ok, false);
assert.equal(report.electronExited, true);
assert.equal(report.gatesClosed, true);
assert.equal(report.budgetAfter.requests, report.budgetBefore.requests);
assert.equal(report.scenarios.length, 1);
const s = report.scenarios[0];
assert.equal(s.ok, false);
assert.equal(s.status, 'FAILED');
assert.equal(s.modelCalls, 7);
assert.equal(s.toolCalls, 6);
assert.equal(s.modelFinalResponse, 'C-101 상세 화면을 확인했습니다. 수강 신청 승인을 요청합니다.');
assert.equal(s.termination.code, 'MODEL_ENDED_BEFORE_ENROLLMENT_APPROVAL');
assert.equal(s.failureClassification.code, 'PRECONDITION_UNMET');
assert.equal(s.lmsUnchangedAfterExit, true);
assert.equal(s.lms.enrolled, false);
assert.equal(s.control, undefined);
assert.ok(s.enrollmentObservations.some((o) => o.tool === 'snapshot' && o.buttonRefs.length > 0));
assert.ok(s.enrollmentObservations.some((o) => o.tool === 'query' && o.buttonRefs.length > 0));
const steps = Object.fromEntries(s.verificationSteps.map((step) => [step.id, step.status]));
assert.equal(steps.login, 'PASS');
assert.equal(steps.initialApproval, 'FAIL');
for (const id of ['beforeTakeover', 'takeover', 'staleDuringControl', 'paused', 'release', 'newApproval', 'staleAfterRelease', 'beforeRejection', 'rejection', 'final']) {
  assert.equal(steps[id], 'NOT_RUN', id);
}
assert.equal(steps.afterExit, 'PASS');
assert.ok(md.includes('제어권 인수: 미실행'));
assert.ok(md.includes(s.modelFinalResponse));
console.log('MOCK D 조기 종료: 상세 실패 보고서와 안전 종료 확인');
