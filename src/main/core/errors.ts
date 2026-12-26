import type { ProviderError, Recovery } from '../providers/types';

const PARAM_RE = /^[A-Za-z0-9_.[\]-]{1,80}$/;

/** error.param 은 필드 경로만 허용한다(형식이 다르면 표시하지 않음). */
export function safeParam(param: unknown): string | undefined {
  return typeof param === 'string' && PARAM_RE.test(param) ? param : undefined;
}

const CODE_RE = /^[A-Za-z0-9_.-]{1,80}$/;

export function safeCode(code: unknown): string | undefined {
  return typeof code === 'string' && CODE_RE.test(code) ? code : undefined;
}

const REQUEST_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

export function safeRequestId(id: unknown): string | undefined {
  return typeof id === 'string' && REQUEST_ID_RE.test(id) ? id : undefined;
}

/** HTTP 응답을 받지 못한 오류(공급사 오류 본문 없음). */
export class ProviderHttpError extends Error {
  constructor(readonly normalized: ProviderError) {
    super(normalized.message);
    this.name = 'ProviderHttpError';
  }
}

export function localError(code: string, message: string, recovery: Recovery = 'NONE'): ProviderHttpError {
  return new ProviderHttpError({ code, message, recovery, fallbackAllowed: false });
}

/** 화면 표시용 요약. 코드·상태·param·마스킹된 사유·요청 ID 만 포함한다. */
export function describeProviderError(n: ProviderError): string {
  const parts: string[] = [];
  if (n.code) parts.push(`code=${n.code}`);
  if (n.status !== undefined) parts.push(`HTTP ${n.status}`);
  if (n.param) parts.push(`param=${n.param}`);
  if (n.detail) parts.push(`사유=${n.detail}`);
  if (n.requestId) parts.push(`요청 ID=${n.requestId}`);
  return parts.length > 0 ? `${n.message} (${parts.join(', ')})` : n.message;
}
