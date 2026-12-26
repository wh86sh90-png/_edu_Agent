/**
 * 실제 공급사 엔드포인트(OpenAI 인증/추론 등) 호출 게이트.
 * 사용자 결정(D-1): 실제 인증은 "공식 사용 적격성 확인 + 사용자 동의" 이후에만 수행한다.
 * 기본값은 항상 비허용이며, 환경변수에 정해진 값이 정확히 설정된 경우에만 열린다.
 * 이 값은 사용자가 직접 설정해야 하며 에이전트/테스트 코드가 설정하지 않는다.
 */
export const LIVE_CONSENT_ENV = 'AI_LAB_ALLOW_LIVE';
export const LIVE_CONSENT_VALUE = 'ELIGIBILITY_CONFIRMED_AND_USER_CONSENTED';

export function isLiveAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LIVE_CONSENT_ENV] === LIVE_CONSENT_VALUE;
}

export class LiveNotAllowedError extends Error {
  constructor(target: string) {
    super(
      `실제 공급사 호출이 차단되었습니다(${target}). 기관용 적격성 확인과 사용자 동의 전에는 모의 서버(루프백)만 허용됩니다.`,
    );
    this.name = 'LiveNotAllowedError';
  }
}
