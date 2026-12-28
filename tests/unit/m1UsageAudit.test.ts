import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditUsage } from '../../scripts/m1-usage-audit.mjs';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'm1-audit-'));
  mkdirSync(join(dir, 'reports'));
  mkdirSync(join(dir, 'user', 'agent'), { recursive: true });
  mkdirSync(join(dir, 'user', 'lab'));
  writeFileSync(join(dir, 'user', 'lab', 'api-budget.m1-openai.json'), JSON.stringify({
    version: 1, requests: 88, catalogRequests: 0, costMicroUsd: 10090, inputTokens: 100, outputTokens: 10, unsettled: 0, reservations: {},
  }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function report(name: string, id: string, minute: number, before: number, after: number, mode = 'live') {
  const usage = (requests: number) => ({ requests, inputTokens: requests * 10, outputTokens: requests, costUsd: requests / 10000, missing: false });
  writeFileSync(join(dir, 'reports', `m1-integration-${name}.json`), JSON.stringify({
    mode,
    ok: true,
    startedAt: `2026-12-28T01:${String(minute).padStart(2, '0')}:00Z`,
    finishedAt: `2026-12-28T01:${String(minute).padStart(2, '0')}:30Z`,
    budgetBefore: usage(before),
    budgetAfter: usage(after),
    scenarios: [{ id, taskId: `task-${name}` }],
  }));
}

function task(id: string, minute: number, calls: number) {
  const at = `2026-12-28T01:${String(minute).padStart(2, '0')}:10Z`;
  return { id, request: `요청 ${id}`, status: 'FAILED', createdAt: at, updatedAt: at, modelCalls: calls, toolCalls: 1 };
}

describe('추가 API 호출 읽기 전용 조사', () => {
  it('B와 E 사이의 LIVE 보고서와 수동 작업을 찾고 기존 파일을 유지한다', () => {
    report('b', 'B', 0, 59, 68);
    report('middle', 'B', 10, 68, 73);
    report('mock', 'C', 12, 0, 0, 'mock');
    report('e', 'E', 30, 80, 88);
    writeFileSync(join(dir, 'user', 'agent', 'tasks.json'), JSON.stringify([
      task('task-b', 0, 9), task('task-middle', 10, 5), task('manual', 20, 7), task('task-e', 30, 8),
    ]));
    writeFileSync(join(dir, 'user', 'agent', 'history.jsonl'), JSON.stringify({
      at: '2026-12-28T01:20:10Z', taskId: 'manual', type: 'tool', summary: 'password=hidden-value',
    }) + '\n');
    const budgetPath = join(dir, 'user', 'lab', 'api-budget.m1-openai.json');
    const before = readFileSync(budgetPath, 'utf8');
    const out = auditUsage({ reportsDir: join(dir, 'reports'), userData: join(dir, 'user') });
    expect(out).toContain('m1-integration-middle.json');
    expect(out).toContain('보고서로 확인된 호출: 5/12회');
    expect(out).toContain('통합 시험 보고서로 확인되지 않은 호출: 7회');
    expect(out).toContain('요청 manual');
    expect(out).not.toContain('요청 task-b');
    expect(out).not.toContain('요청 task-e');
    expect(out).not.toContain('hidden-value');
    expect(readFileSync(budgetPath, 'utf8')).toBe(before);
  });

  it('기록이 없으면 원인을 확인하지 못한 상태로 출력한다', () => {
    const out = auditUsage({ reportsDir: join(dir, 'reports'), userData: join(dir, 'user') });
    expect(out).toContain('B 보고서: 찾지 못함');
    expect(out).toContain('통합 시험 보고서로 확인되지 않은 호출: 12회');
  });
});
