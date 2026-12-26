import { describe, expect, it } from 'vitest';
import { ELIGIBILITY_MATRIX } from '../../src/shared/eligibility';

describe('적격성 매트릭스 일관성', () => {
  it('구독·Runtime 6행과 공식 API Key 3행이 모두 존재한다', () => {
    const keys = new Set(ELIGIBILITY_MATRIX.map((r) => `${r.provider}/${r.mode}`));
    expect(ELIGIBILITY_MATRIX).toHaveLength(9);
    expect(keys.size).toBe(9);
    for (const p of ['openai-api', 'anthropic-api', 'gemini-api']) {
      const r = ELIGIBILITY_MATRIX.find((x) => x.provider === p);
      expect(r?.authTechnical.verdict).toBe('ALLOWED_BY_DOC');
      expect(r?.institutionalDeployment.verdict).toBe('CONDITIONAL');
    }
    expect(keys.has('openai-chatgpt/direct-model')).toBe(true);
    expect(keys.has('openai-chatgpt/agent-runtime')).toBe(true);
    expect(keys.has('anthropic-claude/direct-model')).toBe(true);
    expect(keys.has('anthropic-claude/agent-runtime')).toBe(true);
    expect(keys.has('google-gemini/direct-model')).toBe(true);
    expect(keys.has('google-gemini/agent-runtime')).toBe(true);
  });

  it('실측(LIVE) 증거 없이는 실제 동작 가능성이 ALLOWED/성공으로 표시되지 않는다', () => {
    for (const r of ELIGIBILITY_MATRIX) {
      expect(['NOT_TESTED', 'BLOCKED']).toContain(r.actualOperation.verdict);
      if (r.actualOperation.evidence !== 'LIVE') expect(r.actualOperation.verdict).not.toBe('ALLOWED_BY_DOC');
    }
  });

  it('인증 기술 적격성에 쓰인 NOT_TESTED 가 없고 모든 행에 출처와 확인일이 있다', () => {
    for (const r of ELIGIBILITY_MATRIX) {
      expect(r.authTechnical.verdict).not.toBe('NOT_TESTED');
      expect(r.sources.length).toBeGreaterThan(0);
      expect(r.checkedAt).toBe('2026-12-26');
    }
  });

  it('Claude/Gemini 직접 구독 OAuth 는 BLOCKED, OpenAI 기관 배포는 서면 확인 필요', () => {
    const get = (p: string, m: string) => ELIGIBILITY_MATRIX.find((r) => r.provider === p && r.mode === m);
    expect(get('anthropic-claude', 'direct-model')?.authTechnical.verdict).toBe('BLOCKED');
    expect(get('google-gemini', 'direct-model')?.authTechnical.verdict).toBe('BLOCKED');
    expect(get('openai-chatgpt', 'direct-model')?.institutionalDeployment.verdict).toBe('WRITTEN_CONFIRMATION_REQUIRED');
  });

  it('어떤 행도 기관 배포 적격성을 ALLOWED_BY_DOC 로 주장하지 않는다(D-1)', () => {
    for (const r of ELIGIBILITY_MATRIX) expect(r.institutionalDeployment.verdict).not.toBe('ALLOWED_BY_DOC');
  });
});
