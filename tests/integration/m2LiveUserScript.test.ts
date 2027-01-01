import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function runScript(args: string[]) {
  return spawnSync(process.execPath, [join(ROOT, 'scripts', 'm2-live-integration.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      AI_LAB_ALLOW_API: '',
      AI_LAB_ALLOW_M2_LIVE: '',
      AI_LAB_ALLOW_M2_SCENARIO: '',
      AI_LAB_ALLOW_M2_LIVE_RERUN: '',
    },
  });
}

describe('M2 LIVE 사용자 스크립트 경로', () => {
  it('리눅스 LIVE 와 L5 는 스크립트가 호출 전에 거부하고 보고서를 남긴다', () => {
    const liveOut = mkdtempSync(join(tmpdir(), 'm2-script-live-'));
    const live = runScript(['--live', '--scenario=L1', `--out=${liveOut}`]);
    expect(live.status).not.toBe(0);
    expect(`${live.stdout}${live.stderr}`).toMatch(/MacBook/);
    expect(existsSync(join(liveOut, 'L1-live-refused.json'))).toBe(true);
    expect(existsSync(join(liveOut, 'L1-live-refused.md'))).toBe(true);
    const liveReport = JSON.parse(readFileSync(join(liveOut, 'L1-live-refused.json'), 'utf8')) as {
      verdict: string;
      paidCalls: number;
      electronExited: boolean;
      gateClosedAfter: boolean;
    };
    expect(liveReport.verdict).toBe('BLOCKED');
    expect(liveReport.paidCalls).toBe(0);
    expect(liveReport.electronExited).toBe(true);
    expect(liveReport.gateClosedAfter).toBe(true);

    const l5Out = mkdtempSync(join(tmpdir(), 'm2-script-l5-'));
    const l5 = runScript(['--scenario=L5', `--out=${l5Out}`]);
    expect(l5.status).not.toBe(0);
    expect(`${l5.stdout}${l5.stderr}`).toMatch(/L1~L4/);
    expect(existsSync(join(l5Out, 'L5-mock-refused.json'))).toBe(true);

    const l2Out = mkdtempSync(join(tmpdir(), 'm2-script-l2-'));
    const l2 = runScript(['--live', '--scenario=L2', `--out=${l2Out}`]);
    expect(l2.status).not.toBe(0);
    expect(`${l2.stdout}${l2.stderr}`).toMatch(/MacBook/);
    expect(existsSync(join(l2Out, 'L2-live-refused.json'))).toBe(true);

    const l3Out = mkdtempSync(join(tmpdir(), 'm2-script-l3-'));
    const l3 = runScript(['--live', '--scenario=L3', `--out=${l3Out}`]);
    expect(l3.status).not.toBe(0);
    expect(`${l3.stdout}${l3.stderr}`).toMatch(/MacBook/);
    expect(existsSync(join(l3Out, 'L3-live-refused.json'))).toBe(true);

    const l4Out = mkdtempSync(join(tmpdir(), 'm2-script-l4-'));
    const l4 = runScript(['--live', '--scenario=L4', `--out=${l4Out}`]);
    expect(l4.status).not.toBe(0);
    expect(`${l4.stdout}${l4.stderr}`).toMatch(/L1·L2·L3/);
    expect(existsSync(join(l4Out, 'L4-live-refused.json'))).toBe(true);
  });

  it('빌드가 있으면 닫힌 게이트 MOCK 스크립트가 PASS 하고 유료 요청은 0이다', () => {
    if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) return;
    if (process.env.AI_LAB_M2_SCRIPT_ELECTRON !== '1') return;
    const outDir = mkdtempSync(join(tmpdir(), 'm2-script-mock-'));
    const command = process.platform === 'linux' ? 'xvfb-run' : process.execPath;
    const args = process.platform === 'linux'
      ? ['-a', process.execPath, join(ROOT, 'scripts', 'm2-live-integration.mjs'), '--scenario=L1', `--out=${outDir}`]
      : [join(ROOT, 'scripts', 'm2-live-integration.mjs'), '--scenario=L1', `--out=${outDir}`];
    const result = spawnSync(command, args, {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        AI_LAB_ALLOW_API: '',
        AI_LAB_ALLOW_M2_LIVE: '',
        AI_LAB_ALLOW_M2_SCENARIO: '',
        AI_LAB_ALLOW_M2_LIVE_RERUN: '',
      },
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const report = JSON.parse(readFileSync(join(outDir, 'L1-mock.json'), 'utf8')) as {
      verdict: string;
      requests: number;
      paidCalls: number;
      electronExited: boolean;
      gateClosedAfter: boolean;
    };
    expect(report.verdict).toBe('PASS');
    expect(report.requests).toBe(0);
    expect(report.paidCalls).toBe(0);
    expect(report.electronExited).toBe(true);
    expect(report.gateClosedAfter).toBe(true);
  });
});
