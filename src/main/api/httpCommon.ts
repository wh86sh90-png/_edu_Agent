import { ProviderHttpError, safeCode, safeParam, safeRequestId } from '../core/errors';
import type { FetchLike } from '../net/http';
import type { ProviderError, Recovery } from '../providers/types';
import { redactString } from '../security/redactor';

export interface ErrorShape {
  status?: number;
  code?: string;
  param?: string;
  message?: string;
  requestId?: string;
}

export function safeDetailText(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined;
  const cleaned = redactString(message).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > 160 ? `${cleaned.slice(0, 160)}…` : cleaned;
}

/** 상태·코드로 복구 방법을 정한다. 어떤 경우에도 다른 과금 경로로 넘어가지 않는다. */
export function recoveryFor(status: number | undefined, limitHit: boolean): { recovery: Recovery; message: string } {
  if (limitHit) return { recovery: 'NONE', message: '사용 한도 또는 잔액 부족입니다. 새 요청을 멈추고 공급사 콘솔을 확인하세요.' };
  if (status === 401) return { recovery: 'CHECK_CONFIGURATION', message: 'API Key 가 거부되었습니다. 키를 확인하고 다시 저장하세요.' };
  if (status === 403) return { recovery: 'EXPLAIN_NOT_ELIGIBLE', message: '권한 또는 지역 검사에서 거부되었습니다.' };
  if (status === 402) return { recovery: 'NONE', message: '결제 또는 잔액 문제로 거부되었습니다. 공급사 콘솔을 확인하세요.' };
  if (status === 429) return { recovery: 'BACKOFF', message: '요청 속도 제한에 걸렸습니다. 잠시 뒤 사용자가 직접 다시 실행하세요.' };
  if (status !== undefined && status >= 500) return { recovery: 'BACKOFF', message: '공급사 서버 오류입니다. 자동으로 다시 보내지 않습니다.' };
  if (status === 400 || status === 404 || status === 413 || status === 422) {
    return { recovery: 'CHECK_CONFIGURATION', message: '요청이 거부되었습니다. 오류 코드와 param 을 확인하세요.' };
  }
  return { recovery: 'NONE', message: '분류되지 않은 오류입니다. HTTP 상태와 요청 ID 를 보존했습니다.' };
}

export function toProviderError(e: ErrorShape, limitHit: boolean): ProviderError {
  const r = recoveryFor(e.status, limitHit);
  const code = safeCode(e.code);
  const param = safeParam(e.param);
  const detail = safeDetailText(e.message);
  const requestId = safeRequestId(e.requestId);
  return {
    ...(e.status !== undefined ? { status: e.status } : {}),
    ...(code ? { code } : {}),
    ...(param ? { param } : {}),
    ...(detail ? { detail } : {}),
    ...(requestId ? { requestId } : {}),
    message: r.message,
    recovery: r.recovery,
    fallbackAllowed: false,
  };
}

export async function readJsonBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 네트워크 예외를 공급사 오류로 바꾼다. 메시지에 요청 내용이나 키를 넣지 않는다. */
export function networkFailure(e: unknown): ProviderHttpError {
  if (e instanceof ProviderHttpError) return e;
  if (e instanceof Error && e.name !== 'TypeError' && e.name !== 'AbortError') {
    // 게이트·예산·정책 오류는 메시지를 그대로 보여 준다(키 없음).
    return new ProviderHttpError({ code: e.name, message: redactString(e.message), recovery: 'NONE', fallbackAllowed: false });
  }
  return new ProviderHttpError({ code: 'network_error', message: '네트워크 요청에 실패했습니다.', recovery: 'BACKOFF', fallbackAllowed: false });
}

export async function send(fetchFn: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (e) {
    throw networkFailure(e);
  }
}
