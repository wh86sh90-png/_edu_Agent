import { describe, expect, it } from 'vitest';
import { decideInstitutionRequest, resolveInstitutionNavigation } from '../../src/main/m2/browser/policy';
import { mockPortalAProfile, mockPortalBProfile } from '../../src/main/m2/browser/profiles';
import { isM2LiveAllowed, M2_BUDGET_LIMITS } from '../../src/main/m2/budget';
import { MockInstitution } from '../../src/mock-institution/server';
import { redactPersonal, sanitizeForModel } from '../../src/main/m2/browser/privacy';
import { classifyScreen, parseMyRoomTables, parseSearchTables } from '../../src/main/m2/browser/recognition';

describe('M2-2 기관 정책과 인식', () => {
  it('모의 기관 경로만 허용하고 실제 기관·외부 사이트는 차단한다', async () => {
    const a = new MockInstitution({ variant: 'portal-a' });
    const b = new MockInstitution({ variant: 'portal-b' });
    await a.start();
    await b.start();
    try {
      const pa = mockPortalAProfile(a);
      const pb = mockPortalBProfile(b);
      expect(decideInstitutionRequest(`${a.origin}/search`, pa).allowed).toBe(true);
      expect(decideInstitutionRequest(`${b.origin}/catalog`, pb).allowed).toBe(true);
      expect(decideInstitutionRequest(`${a.origin}/catalog`, pa).allowed).toBe(false);
      expect(decideInstitutionRequest('https://edu.cbe.go.kr/', pa).allowed).toBe(false);
      expect(decideInstitutionRequest('https://example.com/', pa).allowed).toBe(false);
      expect(() => resolveInstitutionNavigation('https://edu.cbe.go.kr/', pa)).toThrow();
      expect(() => resolveInstitutionNavigation('//example.com/x', pa)).toThrow();
      expect(pa.documentedStartUrl).toBe('https://edu.cbe.go.kr/');
      expect(pa.liveAccessEnabled).toBe(false);
      expect(pa.allowedOrigin).not.toContain('edu.cbe.go.kr');
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('화면 종류와 표 파싱은 기관 경로 설정만 사용한다', async () => {
    const b = new MockInstitution({ variant: 'portal-b' });
    await b.start();
    try {
      const pb = mockPortalBProfile(b);
      expect(classifyScreen(`${b.origin}/signin`, '로그인', true, pb)).toBe('login');
      expect(classifyScreen(`${b.origin}/catalog`, '강좌 찾기', false, pb)).toBe('search');
      expect(classifyScreen(`${b.origin}/learning`, '수강 현황', false, pb)).toBe('my_room');
      expect(parseSearchTables([[[{ text: '정보보안 공통과정', href: '/item/Q-301' }, { text: 'Q-301', href: null }, { text: '2026', href: null }, { text: '3', href: null }]]])).toEqual([
        { externalCourseId: 'Q-301', title: '정보보안 공통과정', educationYear: 2026, hours: 3 },
      ]);
      expect(parseMyRoomTables([[[{ text: '정보보안 공통과정', href: '/item/Q-301' }, { text: 'Q-301', href: null }, { text: '미확인', href: null }, { text: '미이수', href: null }]]])[0]?.progressPercent).toBeNull();
    } finally {
      await b.stop();
    }
  });

  it('로그인 화면과 개인정보는 모델 입력에서 제거한다', async () => {
    const a = new MockInstitution({ variant: 'portal-a' });
    await a.start();
    try {
      const pa = mockPortalAProfile(a);
      expect(sanitizeForModel({
        profile: pa,
        payload: { institutionId: pa.institutionId, screen: 'login', url: `${a.origin}/login`, title: '로그인', text: '비밀번호', elements: [], loginState: 'logged_out' },
      })).toBeNull();
      const redacted = redactPersonal('이름 가상학습자A 교직원번호 MOCK-1001 연락처 010-0000-1001 이메일 learner-a@example.test', pa);
      expect(redacted).not.toContain('가상학습자A');
      expect(redacted).not.toContain('MOCK-1001');
      expect(redacted).not.toContain('010-0000-1001');
      expect(redacted).not.toContain('learner-a@example.test');
    } finally {
      await a.stop();
    }
  });

  it('M2 실제 호출 게이트는 잠겨 있고 예산 상한은 유지된다', () => {
    expect(isM2LiveAllowed()).toBe(false);
    expect(M2_BUDGET_LIMITS).toEqual({ maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 });
  });
});
