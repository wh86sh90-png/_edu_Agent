import { describe, expect, it } from 'vitest';
import { SafeLogger } from '../../src/main/security/logger';
import { maskEmail, redactString, redactValue, REDACTED } from '../../src/main/security/redactor';

const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJl';

describe('redactor', () => {
  it('JWT, Bearer, 이메일을 문자열에서 가린다', () => {
    const out = redactString(`id=${JWT} Authorization: Bearer abcdefghijklmnop mail student.test@example.com`);
    expect(out).not.toContain(JWT);
    expect(out).not.toContain('abcdefghijklmnop');
    expect(out).not.toContain('student.test@example.com');
  });

  it('URL 쿼리의 code/state/nonce/token 값을 가린다', () => {
    const out = redactString('GET /cb?code=AAA111&state=BBB222&nonce=CCC333&scope=openid');
    expect(out).not.toMatch(/AAA111|BBB222|CCC333/);
    expect(out).toContain('scope=openid');
  });

  it('key=value / JSON 형태의 토큰 필드를 가린다', () => {
    const out = redactString('{"access_token":"secretvalue123","refresh_token": "another_secret"}');
    expect(out).not.toMatch(/secretvalue123|another_secret/);
  });

  it('중첩 객체의 민감 키와 Error 메시지를 가린다', () => {
    const v = redactValue({ a: { access_token: 'x1', list: [{ Authorization: 'Bearer zzzzzzzzzz' }] }, e: new Error(`boom ${JWT}`) }) as {
      a: { access_token: string; list: Array<{ Authorization: string }> };
      e: { message: string };
    };
    expect(v.a.access_token).toBe(REDACTED);
    expect(v.a.list[0]?.Authorization).toBe(REDACTED);
    expect(v.e.message).not.toContain(JWT);
  });

  it('maskEmail 은 로컬 파트를 첫 글자만 남긴다', () => {
    expect(maskEmail('student.test@example.com')).toBe('s***@example.com');
    expect(maskEmail('invalid')).toBe(REDACTED);
  });

  it('SafeLogger 는 메시지와 메타 모두에서 카나리 값을 지운다', () => {
    const sunk: string[] = [];
    const log = new SafeLogger('t', { write: (l) => sunk.push(l) });
    log.info(`token ${JWT}`, { refresh_token: 'CANARY_RT', note: 'mail a@b.co Bearer CANARYBEARER123' });
    const all = [...sunk, ...log.lines].join('\n');
    expect(all).not.toMatch(/CANARY_RT|CANARYBEARER123|a@b\.co/);
    expect(all).not.toContain(JWT);
  });
});
