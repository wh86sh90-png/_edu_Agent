import { describe, expect, it } from 'vitest';
import { decideInstitutionRequest, resolveInstitutionNavigation } from '../../src/main/m2/browser/policy';
import { mockPortalAProfile, mockPortalBProfile } from '../../src/main/m2/browser/profiles';
import { MockInstitutionRegistry } from '../../src/main/m2/browser/registry';
import { isM2LiveAllowed, M2_BUDGET_LIMITS } from '../../src/main/m2/budget';
import { MockInstitution } from '../../src/mock-institution/server';
import { businessModelPayload, redactPersonal, sanitizeForModel } from '../../src/main/m2/browser/privacy';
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
      expect(decideInstitutionRequest(`${a.origin}/search`, pa, 'GET').allowed).toBe(true);
      expect(decideInstitutionRequest(`${b.origin}/catalog`, pb, 'HEAD').allowed).toBe(true);
      expect(decideInstitutionRequest(`${a.origin}/catalog`, pa).allowed).toBe(false);
      expect(decideInstitutionRequest(`${b.origin}/search`, pa).allowed).toBe(false);
      expect(() => resolveInstitutionNavigation(`${b.origin}/search`, pa)).toThrow();
      expect(() => resolveInstitutionNavigation('//127.0.0.1/x', pa)).toThrow();
      expect(pa.documentedStartUrl).toBe('https://edu.cbe.go.kr/');
      expect(pa.liveAccessEnabled).toBe(false);
      expect(pa.allowedOrigin).toBe(a.origin);
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('허용 경로라도 로그인 POST 외 상태 변경 메서드는 차단한다', async () => {
    const a = new MockInstitution({ variant: 'portal-a' });
    await a.start();
    try {
      const pa = mockPortalAProfile(a);
      expect(decideInstitutionRequest(`${a.origin}/login`, pa, 'POST').allowed).toBe(true);
      expect(decideInstitutionRequest(`${a.origin}/search`, pa, 'POST').allowed).toBe(false);
      expect(decideInstitutionRequest(`${a.origin}/search`, pa, 'PUT').allowed).toBe(false);
      expect(decideInstitutionRequest(`${a.origin}/my-room`, pa, 'DELETE').allowed).toBe(false);
      expect(decideInstitutionRequest(`${a.origin}/courses/P-201/enroll`, pa, 'POST').allowed).toBe(false);
    } finally {
      await a.stop();
    }
  });

  it('세션 등록 전에도 루프백 모의 기관만 등록할 수 있다', async () => {
    const a = new MockInstitution({ variant: 'portal-a' });
    await a.start();
    try {
      const registry = new MockInstitutionRegistry();
      const pa = mockPortalAProfile(a);
      expect(registry.register(pa).allowedOrigin).toBe(a.origin);
      expect(() => registry.require({ ...pa, allowedOrigin: 'http://127.0.0.2:9' })).toThrow(/루프백|실제 기관|등록된/);
      expect(() => registry.register({ ...pa, institutionId: 'cbe-live', allowedOrigin: a.origin })).toThrow(/모의 기관/);
      const other = new MockInstitutionRegistry();
      expect(() => other.require(pa)).toThrow(/등록되지 않은/);
    } finally {
      await a.stop();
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
      expect(parseMyRoomTables([[[{ text: '정보보안 공통과정', href: '/item/Q-301' }, { text: 'Q-301', href: null }, { text: '미확인', href: null }, { text: '미이수', href: null }]]])[0]?.educationYear).toBeNull();
      expect(parseMyRoomTables([[[{ text: '정보보안 공통과정', href: '/item/Q-301' }, { text: 'Q-301', href: null }, { text: '20%', href: null }, { text: '미이수', href: null }, { text: '2026', href: null }]]])[0]?.educationYear).toBe(2026);
    } finally {
      await b.stop();
    }
  });

  it('모델 입력은 최소 업무 필드만 두고 개인정보를 제거한다', async () => {
    const a = new MockInstitution({ variant: 'portal-a' });
    await a.start();
    try {
      const pa = mockPortalAProfile(a);
      expect(sanitizeForModel({
        profile: pa,
        payload: { institutionId: pa.institutionId, screen: 'login', loginState: 'logged_out' },
      })).toBeNull();
      const model = sanitizeForModel({
        profile: pa,
        payload: businessModelPayload({
          institutionId: pa.institutionId,
          screen: 'search',
          loginState: 'logged_in',
          courses: [{ title: '개인정보 보호 연수', externalCourseId: 'P-201', educationYear: 2026, hours: 2 }],
        }),
      });
      expect(model).toEqual({
        institutionId: 'mock-portal-a',
        screen: 'search',
        loginState: 'logged_in',
        courses: [{ title: '개인정보 보호 연수', externalCourseId: 'P-201', educationYear: 2026, hours: 2 }],
      });
      expect(JSON.stringify(model)).not.toMatch(/url|text|elements|가상학습자|MOCK-|010-|@example|tok_|N\d{10}|비밀번호/);
      const quoted = sanitizeForModel({
        profile: pa,
        payload: businessModelPayload({
          institutionId: pa.institutionId,
          screen: 'search',
          loginState: 'logged_in',
          courses: [{ title: '이메일 안내 "특수" 과정', externalCourseId: 'P-201', educationYear: 2026, hours: 2 }],
        }),
      });
      expect(quoted?.courses?.[0]?.title).toContain('특수');
      expect(quoted?.courses?.[0]?.externalCourseId).toBe('P-201');
      expect(() => JSON.parse(JSON.stringify(quoted))).not.toThrow();
      expect(JSON.parse(JSON.stringify(quoted)).courses[0].title).toContain('특수');
      const redacted = redactPersonal('이름 가상학습자A 교직원번호 MOCK-1001 나이스 N0000001001 연락처 010-0000-1001 이메일 learner-a@example.test 인증토큰 tok_learner-a_secret 비밀번호 mock-portal-pass-a', pa);
      expect(redacted).not.toContain('가상학습자A');
      expect(redacted).not.toContain('MOCK-1001');
      expect(redacted).not.toContain('N0000001001');
      expect(redacted).not.toContain('010-0000-1001');
      expect(redacted).not.toContain('learner-a@example.test');
      expect(redacted).not.toContain('tok_learner-a_secret');
      expect(redacted).not.toContain('mock-portal-pass-a');
    } finally {
      await a.stop();
    }
  });

  it('M2 실제 호출 게이트는 잠겨 있고 예산 상한은 유지된다', () => {
    expect(isM2LiveAllowed()).toBe(false);
    expect(M2_BUDGET_LIMITS).toEqual({ maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 });
  });
});
