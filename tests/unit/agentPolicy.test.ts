import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HistoryStore } from '../../src/main/agent/history';
import { validateArgs } from '../../src/main/agent/schema';
import { isStateChangingClick } from '../../src/main/agent/tools';
import { decideRequest, loginApprovalFingerprint, resolveNavigation } from '../../src/main/browser/policy';
import { DEFAULT_AGENT_LIMITS } from '../../src/main/agent/engine';

describe('에이전트 정책', () => {
  it('기본 상한은 승인된 초기값이다', () => {
    expect(DEFAULT_AGENT_LIMITS).toMatchObject({ maxModelCalls: 20, maxToolCalls: 40, taskTimeoutMs: 300_000, toolTimeoutMs: 10_000 });
  });

  it('스키마는 알 수 없는 필드와 잘못된 형식을 거부한다', () => {
    const schema = { type: 'object' as const, properties: { path: { type: 'string' as const, minLength: 1, maxLength: 20 } }, required: ['path'], additionalProperties: false as const };
    expect(validateArgs(schema, { path: '/my' }).ok).toBe(true);
    expect(validateArgs(schema, { path: '/my', extra: 1 }).ok).toBe(false);
    expect(validateArgs(schema, { path: 1 }).ok).toBe(false);
  });

  it('허용 경로만 통과하고 시나리오·외부 경로는 거부한다', () => {
    const origin = 'http://127.0.0.1:9';
    expect(decideRequest(`${origin}/courses/C-101`, origin).allowed).toBe(true);
    expect(decideRequest(`${origin}/scenario/state`, origin).allowed).toBe(false);
    expect(decideRequest('https://example.com/', origin).allowed).toBe(false);
    expect(() => resolveNavigation('/../my', origin)).toThrow();
  });

  it('로그인 승인 지문은 같은 로그인 경로의 쿼리 차이를 무시하고, 경로가 바뀌면 달라진다', () => {
    expect(loginApprovalFingerprint('http://127.0.0.1:9/login?expired=1')).toBe(loginApprovalFingerprint('http://127.0.0.1:9/login'));
    expect(loginApprovalFingerprint('http://127.0.0.1:9/login')).not.toBe(loginApprovalFingerprint('http://127.0.0.1:9/health'));
  });

  it('신청·시청 클릭은 상태 변경으로 판정한다', () => {
    expect(isStateChangingClick({ role: 'button', name: '수강 신청', tag: 'button', formAction: '/courses/C-101/enroll', href: null })).toBe(true);
    expect(isStateChangingClick({ role: 'button', name: '30초 시청', tag: 'button', formAction: null, href: null })).toBe(true);
    expect(isStateChangingClick({ role: 'link', name: '과정 검색', tag: 'a', formAction: null, href: '/courses' })).toBe(false);
  });

  it('재시작 시 진행 중 작업은 복구 대기로 바뀌고 자동 재개하지 않는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hist-'));
    const a = new HistoryStore(dir);
    await a.put({ id: 't1', request: '신청', goal: { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' }, status: 'RUNNING', createdAt: '2026-01-01', updatedAt: '2026-01-01', modelCalls: 1, toolCalls: 1 });
    const b = new HistoryStore(dir);
    await b.load();
    expect(b.get('t1')?.status).toBe('RECOVERING');
    await rm(dir, { recursive: true, force: true });
  });
});
