import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  antigravityRuntime,
  claudeDirect,
  claudeRuntime,
  geminiDirect,
} from '../../src/main/providers/blockedStubs';
import { BlockedError } from '../../src/main/providers/types';

afterEach(() => vi.restoreAllMocks());

describe('Claude/Gemini 스텁 (BLOCKED / 미구현)', () => {
  it('직접 구독 OAuth 모델 호출은 BlockedError 이고 네트워크를 쓰지 않는다', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    for (const p of [claudeDirect(), geminiDirect()]) {
      await expect(p.signIn()).rejects.toBeInstanceOf(BlockedError);
      await expect(p.listModels()).rejects.toBeInstanceOf(BlockedError);
      await expect(
        (async () => {
          for await (const _ of p.stream({ model: 'm', input: [] })) void _;
        })(),
      ).rejects.toBeInstanceOf(BlockedError);
      expect((await p.getSession()).connected).toBe(false);
      expect(p.policy().supported).toBe('no');
      expect(p.policy().sources.length).toBeGreaterThan(0);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('Agent Runtime 스텁은 credentialOwnership=runtime 이고 어떤 동작도 수행하지 않는다', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    for (const r of [claudeRuntime(), antigravityRuntime()]) {
      expect(r.mode).toBe('agent-runtime');
      expect(r.credentialOwnership).toBe('runtime');
      await expect(r.detectRuntime()).rejects.toBeInstanceOf(BlockedError);
      await expect(r.startSession({ workspace: '/tmp/x' })).rejects.toBeInstanceOf(BlockedError);
      await expect(r.authState()).rejects.toBeInstanceOf(BlockedError);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('Runtime Provider 는 토큰을 다루는 메서드를 갖지 않는다(인터페이스 분리)', () => {
    const r = claudeRuntime() as unknown as Record<string, unknown>;
    for (const forbidden of ['signIn', 'refresh', 'getToken', 'listModels', 'stream', 'importToken']) {
      expect(r[forbidden]).toBeUndefined();
    }
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe('금지 방식 정적 검사 (src/)', () => {
  const forbidden = [
    /ANTHROPIC_API_KEY/,
    /GEMINI_API_KEY/,
    /GOOGLE_API_KEY/,
    /CLAUDE_CODE_OAUTH_TOKEN/,
    /setup-token/,
    /\.claude\//,
    /\.gemini\//,
    /oauth_creds/,
    /backend-api/,
    /child_process/,
    /keytar/,
  ];
  const files = walk(join(process.cwd(), 'src'));
  it('소스가 존재한다', () => expect(files.length).toBeGreaterThan(10));
  it.each(forbidden.map((r) => [String(r), r] as const))('%s 패턴이 src 에 없다', (_n, re) => {
    const hits = files.filter((f) => re.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
