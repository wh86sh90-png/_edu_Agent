import { describe, expect, it } from 'vitest';
import { normalizeOpenAIError } from '../../src/main/providers/openai-chatgpt/errors';

describe('ChatGPT 플랜 오류 정규화(문서 표 기준)', () => {
  const cases: Array<[string, string]> = [
    ['subscription_sharing_user_not_eligible', 'EXPLAIN_NOT_ELIGIBLE'],
    ['subscription_sharing_usage_limit_exceeded', 'OPEN_USAGE_SETTINGS'],
    ['subscription_sharing_usage_unavailable', 'BACKOFF'],
    ['subscription_sharing_unsupported_capability', 'REMOVE_CAPABILITY'],
    ['subscription_sharing_route_not_supported', 'CHECK_CONFIGURATION'],
    ['subscription_sharing_invalid_user', 'RELOGIN'],
    ['chatpass_v2_scope_not_authorized', 'CHECK_CONFIGURATION'],
    ['chatpass_v2_invalid_authorization_context', 'CHECK_CONFIGURATION'],
    ['subscription_sharing_user_unavailable', 'BACKOFF'],
  ];
  it.each(cases)('%s → %s, 폴백 금지', (code, recovery) => {
    const n = normalizeOpenAIError({ status: 400, body: { error: { code, param: 'p' } }, requestId: 'req_1' });
    expect(n.recovery).toBe(recovery);
    expect(n.code).toBe(code);
    expect(n.requestId).toBe('req_1');
    expect(n.fallbackAllowed).toBe(false);
  });

  it('스트림 전 HTTP 상태: 401/403/503', () => {
    expect(normalizeOpenAIError({ status: 401 }).recovery).toBe('RELOGIN');
    expect(normalizeOpenAIError({ status: 403 }).recovery).toBe('EXPLAIN_NOT_ELIGIBLE');
    expect(normalizeOpenAIError({ status: 503 }).recovery).toBe('BACKOFF');
  });

  it('분류되지 않은 오류도 폴백을 허용하지 않는다', () => {
    const n = normalizeOpenAIError({ status: 418 });
    expect(n.recovery).toBe('NONE');
    expect(n.fallbackAllowed).toBe(false);
    expect(normalizeOpenAIError({ status: 502 }).recovery).toBe('BACKOFF');
  });

  it('스트림 중 error 객체도 분류한다', () => {
    const n = normalizeOpenAIError({ errorObject: { code: 'subscription_sharing_usage_limit_exceeded' } });
    expect(n.recovery).toBe('OPEN_USAGE_SETTINGS');
  });
});
