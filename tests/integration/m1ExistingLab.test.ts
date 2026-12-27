import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../..');

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('M1 통합 시험의 기존 Test Lab 보호', () => {
  it('이미 실행 중인 Test Lab 프로세스를 종료하지 않고 시험을 멈춘다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lab-m1-existing-'));
    mkdirSync(dir, { recursive: true });
    const holder = join(dir, 'hold.mjs');
    writeFileSync(holder, 'setInterval(() => {}, 1000);\n');

    const existing = spawn(process.execPath, [holder, `--user-data-dir=${dir}`], { stdio: 'ignore' });
    try {
      expect(existing.pid).toBeTruthy();
      symlinkSync(`${hostname()}-${existing.pid}`, join(dir, 'SingletonLock'));
      const deadline = Date.now() + 2_000;
      while (!processAlive(existing.pid!) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(processAlive(existing.pid!)).toBe(true);

      const result = spawnSync(
        process.execPath,
        [join(ROOT, 'scripts', 'm1-integration.mjs'), '--scenario=A', `--user-data=${dir}`],
        {
          cwd: ROOT,
          encoding: 'utf8',
          env: {
            ...process.env,
            M1_INTEGRATION_SESSION: '1',
            AI_LAB_ALLOW_API: '',
            AI_LAB_ALLOW_M1_LIVE: '',
            AI_LAB_ALLOW_LIVE: '',
          },
          timeout: 30_000,
        },
      );

      expect(result.status).not.toBe(0);
      expect(`${result.stdout}\n${result.stderr}`).toMatch(/이미 실행 중/);
      expect(processAlive(existing.pid!)).toBe(true);
    } finally {
      if (existing.pid && processAlive(existing.pid)) existing.kill('SIGTERM');
    }
  });
});
