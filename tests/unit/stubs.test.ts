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
  // 2026-12-26: 사용자가 공식 API Key 방식을 승인했다. 검사의 뜻은 "API Key 경로가 없다"에서
  // "키를 환경변수나 코드에서 읽지 않는다"로 바뀌었다. 키 환경변수 이름 금지는 유지하고 OPENAI_API_KEY 를 추가했다.
  const forbidden = [
    /OPENAI_API_KEY/,
    /ANTHROPIC_API_KEY/,
    /GEMINI_API_KEY/,
    /GOOGLE_API_KEY/,
    /ANTHROPIC_AUTH_TOKEN/,
    /from ['"](openai|@anthropic-ai\/sdk|@google\/genai)['"]/,
    /\bsk-[A-Za-z0-9_-]{16,}/,
    /\bAIza[A-Za-z0-9_-]{20,}/,
    /dotenv/,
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

  const ENV_ALLOWLIST = new Set(['AI_LAB_ALLOW_LIVE', 'AI_LAB_ALLOW_API', 'AI_LAB_MODEL', 'ELECTRON_RENDERER_URL', 'AI_LAB_M1_RUN_LIMIT', 'AI_LAB_M1_MOCK_CONTROL', 'AI_LAB_M2_BROWSER_HEADLESS', 'AI_LAB_M2_MOCK_BROWSER_LOGIN', 'AI_LAB_M2_LIVE_SCENARIO', 'AI_LAB_M2_BUDGET_PATH', 'AI_LAB_API_CREDENTIALS_FROM', 'AI_LAB_M2_TEST_HARNESS', 'AI_LAB_M2_TEST_OPENAI_BASE', 'AI_LAB_ALLOW_M2_LIVE_RERUN']);
  it('process.env 는 허용 목록의 이름만 읽는다(키를 환경변수에서 읽지 않음)', () => {
    const hits: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([^'"]+)['"]\s*\])/g)) {
        const name = m[1] ?? m[2] ?? '';
        if (!ENV_ALLOWLIST.has(name)) hits.push(`${f}: ${name}`);
      }
      if (/process\.env\s*\[(?!\s*['"])/.test(src) || /\.\.\.process\.env/.test(src)) hits.push(`${f}: 동적 접근`);
    }
    expect(hits).toEqual([]);
  });

  it('구독 워크플로우와 IPC 는 구독 모듈과 API 어댑터를 import 하지 않는다', () => {
    const bounded = files.filter((f) => f.includes(`${join('src', 'main', 'lab')}`) || f.endsWith(join('src', 'main', 'ipc.ts')));
    expect(bounded.length).toBeGreaterThan(2);
    const hits = bounded.filter((f) => /providers\/openai-chatgpt|api\/(openaiApiClient|anthropicApiClient|geminiApiClient)/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
