import { redactString } from '../../security/redactor';
import type { ProviderError, Recovery } from '../types';

const PARAM_RE = /^[A-Za-z0-9_.[\]-]{1,80}$/;

/** error.param 은 필드 경로만 허용한다(형식이 다르면 표시하지 않음). */
export function safeParam(param: unknown): string | undefined {
  return typeof param === 'string' && PARAM_RE.test(param) ? param : undefined;
}

/** 서버 메시지를 표시용으로 정리한다: 토큰/이메일 마스킹, 제어문자 제거, 160자 절단. */
export function safeDetail(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined;
  const cleaned = redactString(message).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > 160 ? `${cleaned.slice(0, 160)}…` : cleaned;
}

/**
 * ChatGPT plan 오류 분류. 출처: errors-and-recovery (확인일 2026-12-26).
 * 어떤 경우에도 다른 과금 경로(API 키 등)로 폴백하지 않는다.
 */
const BY_CODE: Record<string, { recovery: Recovery; message: string }> = {
  subscription_sharing_user_not_eligible: {
    recovery: 'EXPLAIN_NOT_ELIGIBLE',
    message: '선택한 사용자/워크스페이스/정책에서 ChatGPT 플랜 사용이 불가합니다. 같은 요청을 반복하거나 OAuth를 반복하지 마세요.',
  },
  subscription_sharing_usage_limit_exceeded: {
    recovery: 'OPEN_USAGE_SETTINGS',
    message: 'ChatGPT 플랜(또는 앱별) 사용 한도에 도달했습니다. 새 요청을 중단하고 ChatGPT 설정 → Usage 를 확인하세요.',
  },
  subscription_sharing_usage_unavailable: {
    recovery: 'BACKOFF',
    message: '사용량 가용 여부를 확인하지 못했습니다. 자격증명은 유지하고 잠시 후 재시도하세요.',
  },
  subscription_sharing_unsupported_capability: {
    recovery: 'REMOVE_CAPABILITY',
    message: '지원되지 않는 입력/도구/기능이 포함되었습니다. error.param 을 확인해 제거하세요. 같은 본문을 재시도하지 마세요.',
  },
  subscription_sharing_route_not_supported: {
    recovery: 'CHECK_CONFIGURATION',
    message: '이 흐름에서 지원하지 않는 엔드포인트/메서드입니다.',
  },
  subscription_sharing_invalid_user: {
    recovery: 'RELOGIN',
    message: '구독자 컨텍스트를 검증하지 못했습니다. 요청 ID를 보존하고, 폐기 확정 또는 갱신 종료 오류일 때 다시 로그인하세요.',
  },
  chatpass_v2_scope_not_authorized: {
    recovery: 'CHECK_CONFIGURATION',
    message: '서명된 권한 컨텍스트가 이 작업을 허용하지 않습니다. 재시도나 과금 경로 변경 없이 클라이언트/권한 설정을 점검하세요.',
  },
  chatpass_v2_invalid_authorization_context: {
    recovery: 'CHECK_CONFIGURATION',
    message: '서명된 권한 컨텍스트가 올바르지 않습니다. 클라이언트/권한 설정을 점검하세요.',
  },
  subscription_sharing_user_unavailable: {
    recovery: 'BACKOFF',
    message: '사용자/워크스페이스 정보를 일시적으로 확인할 수 없습니다. 자격증명을 유지하고 재시도하세요.',
  },
};

const BY_STATUS_BEFORE_STREAM: Record<number, { recovery: Recovery; message: string }> = {
  401: { recovery: 'RELOGIN', message: '서명된 신원 또는 직접 사용 권한이 거부되었습니다. 선택된 계정과 부여된 scope 를 확인하세요.' },
  403: { recovery: 'EXPLAIN_NOT_ELIGIBLE', message: '정책/권한 검사(예: 서비스 지역)에서 거부되었습니다. 제한 사항을 안내하세요.' },
  503: { recovery: 'BACKOFF', message: '직접 라우팅을 일시적으로 사용할 수 없습니다. 자격증명을 유지하고 제한적 백오프로 재시도하세요.' },
};

export interface RawErrorInput {
  status?: number;
  body?: unknown;
  requestId?: string;
  /** 스트림 중 response.failed 의 error 객체 등 */
  errorObject?: { code?: string; param?: string; message?: string };
}

export function normalizeOpenAIError(input: RawErrorInput): ProviderError {
  const obj =
    input.errorObject ??
    (typeof input.body === 'object' && input.body !== null
      ? ((input.body as { error?: { code?: string; param?: string; message?: string } }).error ?? undefined)
      : undefined);
  const code = obj?.code;
  const known = code ? BY_CODE[code] : undefined;
  const param = safeParam(obj?.param);
  const detail = safeDetail(obj?.message);
  const base = {
    fallbackAllowed: false as const,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(detail ? { detail } : {}),
  };
  if (known) {
    return {
      ...base,
      ...(input.status !== undefined ? { status: input.status } : {}),
      code: code as string,
      ...(param ? { param } : {}),
      message: known.message,
      recovery: known.recovery,
    };
  }
  const byStatus = input.status !== undefined ? BY_STATUS_BEFORE_STREAM[input.status] : undefined;
  if (byStatus) {
    return {
      ...base,
      status: input.status as number,
      ...(code ? { code } : {}),
      ...(param ? { param } : {}),
      message: byStatus.message,
      recovery: byStatus.recovery,
    };
  }
  return {
    ...base,
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(code ? { code } : {}),
    ...(param ? { param } : {}),
    message: '분류되지 않은 오류입니다. HTTP 상태와 요청 ID 를 보존했습니다.',
    recovery: input.status !== undefined && input.status >= 500 ? 'BACKOFF' : 'NONE',
  };
}

/** 화면 표시용 요약. 코드·상태·param·마스킹된 사유·요청 ID 만 포함한다(토큰, 계정 정보 없음). */
export function describeProviderError(n: ProviderError): string {
  const parts: string[] = [];
  if (n.code) parts.push(`code=${n.code}`);
  if (n.status !== undefined) parts.push(`HTTP ${n.status}`);
  if (n.param) parts.push(`param=${n.param}`);
  if (n.detail) parts.push(`사유=${n.detail}`);
  if (n.requestId) parts.push(`요청 ID=${n.requestId}`);
  return parts.length > 0 ? `${n.message} (${parts.join(', ')})` : n.message;
}
