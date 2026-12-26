export type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_TESTED';

/** DOC: 공식 문서 확인, MOCK: 모의 서버/단위 테스트, LIVE: 실계정 실측, MANUAL: 사용자 수동 확인 */
export type Evidence = 'DOC' | 'MOCK' | 'LIVE' | 'MANUAL';

export type ProviderId = 'openai-chatgpt' | 'anthropic-claude' | 'google-gemini' | 'openai-api' | 'anthropic-api' | 'gemini-api';

/** 연동 방식: 모델을 직접 호출(Model Provider) vs 공급사의 공식 Agent Runtime 실행(Agent Runtime Provider) */
export type IntegrationMode = 'direct-model' | 'agent-runtime';

/**
 * 적격성 판정 어휘 (PASS/FAIL 은 실측 테스트 전용이므로 적격성에는 쓰지 않는다)
 * - ALLOWED_BY_DOC: 공식 원문이 명시적으로 허용
 * - CONDITIONAL: 조건부 허용(조건 충족 여부를 이 프로젝트가 입증해야 함)
 * - WRITTEN_CONFIRMATION_REQUIRED: 원문이 불명확/충돌 → 서면 확인 필요
 * - BLOCKED: 공식 원문이 금지하거나 대상에서 제외
 * - NOT_TESTED: 아직 실측하지 않음(동작 가능성 축 전용)
 */
export type Verdict =
  | 'ALLOWED_BY_DOC'
  | 'CONDITIONAL'
  | 'WRITTEN_CONFIRMATION_REQUIRED'
  | 'BLOCKED'
  | 'NOT_TESTED';

export interface EligibilityAxis {
  verdict: Verdict;
  evidence: Evidence;
  summary: string;
}

export interface EligibilityRow {
  provider: ProviderId;
  mode: IntegrationMode;
  label: string;
  /** 1. 인증 기술 적격성: 공식 인증 경로가 이 연동 방식에 존재하는가 */
  authTechnical: EligibilityAxis;
  /** 2. 실제 동작 가능성: 실측 결과 */
  actualOperation: EligibilityAxis;
  /** 3. 기관용 배포 적격성: 교육청 소속 교직원 대상 기관용 서비스에 쓸 수 있는가 */
  institutionalDeployment: EligibilityAxis;
  sources: string[];
  checkedAt: string;
}

export interface SessionSummary {
  connected: boolean;
  /** 마스킹된 표시용 라벨. 원문 이메일/토큰은 renderer로 전달하지 않는다. */
  accountLabel?: string;
  planUsageEnabled: boolean;
  expiresAt?: string;
}
