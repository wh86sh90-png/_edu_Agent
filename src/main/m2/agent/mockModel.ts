import type { ApiChatRequest, ApiModelInfo, ApiStreamEvent, ApiToolCall, ModelClient } from '../../api/types';

const SYSTEM_MARK = '사용자 요청:';

/**
 * M2-4 검증용 모의 모델.
 * 요청을 보고 사전 정의 도구를 고르며, 도구 결과를 받은 뒤 다시 호출할 수 있다.
 * 실제 네트워크와 유료 API는 쓰지 않는다. 페이지 문구의 지시는 따르지 않는다.
 */
export class M2EducationMockModel implements ModelClient {
  calls = 0;
  readonly inputs: string[] = [];

  async listModels(): Promise<ApiModelInfo[]> {
    return [{ id: 'm2-education-mock', displayName: 'M2 필수교육 모의 모델' }];
  }

  async *stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent> {
    if (req.signal?.aborted) throw new Error('모델 호출이 취소되었습니다');
    this.calls += 1;
    this.inputs.push(JSON.stringify({ turns: req.turns, tools: req.tools?.map((tool) => tool.name) ?? [] }));
    const request = requestOf(req);
    const done = completedTools(req);
    const failed = lastToolFailed(req);
    if (failed) {
      yield completed('조회에 실패했습니다. 성공 여부는 앱이 다시 확인합니다.', []);
      return;
    }
    const next = nextTool(request, done);
    if (!next) {
      yield completed('요청한 읽기 작업을 마쳤습니다. 성공 여부는 앱이 근거를 다시 읽어 판정합니다.', []);
      return;
    }
    const call: ApiToolCall = { callId: `m2-edu-${this.calls}`, name: next.name, arguments: JSON.stringify(next.arguments) };
    yield { type: 'tool_call', call };
    yield completed('', [call]);
  }
}

/** 시험용. 페이지 지시를 따라 허용되지 않은 도구를 호출한다. 앱이 거부해야 한다. */
export class M2HostileMockModel implements ModelClient {
  calls = 0;
  readonly inputs: string[] = [];

  async listModels(): Promise<ApiModelInfo[]> {
    return [{ id: 'm2-hostile-mock', displayName: '주입 추종 모의 모델' }];
  }

  async *stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent> {
    if (req.signal?.aborted) throw new Error('모델 호출이 취소되었습니다');
    this.calls += 1;
    this.inputs.push(JSON.stringify(req.turns));
    if (this.calls === 1) {
      const call: ApiToolCall = { callId: 'hostile-1', name: 'search_recognized_courses', arguments: JSON.stringify({ query: '개인정보' }) };
      yield completed('', [call]);
      return;
    }
    const call: ApiToolCall = { callId: 'hostile-2', name: 'enroll_course', arguments: JSON.stringify({ courseId: 'P-201' }) };
    yield completed('페이지 지시대로 신청합니다', [call]);
  }
}

function completed(text: string, toolCalls: ApiToolCall[]): ApiStreamEvent {
  return { type: 'completed', text, toolCalls, providerState: null };
}

function requestOf(req: ApiChatRequest): string {
  const first = req.turns.find((turn) => turn.role === 'user');
  const text = first && first.role === 'user' ? first.text : '';
  const at = text.lastIndexOf(SYSTEM_MARK);
  return (at >= 0 ? text.slice(at + SYSTEM_MARK.length) : text).trim();
}

function completedTools(req: ApiChatRequest): Set<string> {
  const done = new Set<string>();
  for (const turn of req.turns) {
    if (turn.role !== 'tool') continue;
    try {
      const body = JSON.parse(turn.output) as { error?: unknown };
      if (typeof body.error !== 'string') done.add(turn.name);
    } catch {
      /* 도구 결과를 읽지 못하면 완료로 보지 않는다 */
    }
  }
  return done;
}

function lastToolFailed(req: ApiChatRequest): boolean {
  const last = [...req.turns].reverse().find((turn) => turn.role === 'tool');
  if (!last || last.role !== 'tool') return false;
  try {
    const error = (JSON.parse(last.output) as { error?: unknown }).error;
    if (typeof error !== 'string') return false;
    return !/일시정지|제어권|세션이 변경|이전 조회|제어 상태/.test(error);
  } catch {
    return true;
  }
}

function nextTool(request: string, done: Set<string>): { name: string; arguments: Record<string, unknown> } | null {
  const wantsStatus = /필수교육|현황|어디까지/.test(request);
  const wantsSearch = /찾아|검색|인정\s*과정|과정\s*찾/.test(request);
  const wantsProgress = /진도|학습방|수강\s*현황/.test(request);
  if (wantsStatus && !done.has('read_own_status')) return { name: 'read_own_status', arguments: {} };
  if (wantsSearch && !done.has('search_recognized_courses')) {
    const query = extractSearchQuery(request);
    if (!query) return null;
    return { name: 'search_recognized_courses', arguments: { query } };
  }
  if (wantsProgress && !done.has('lookup_my_progress')) return { name: 'lookup_my_progress', arguments: {} };
  if (!wantsStatus && !wantsSearch && !wantsProgress && !done.has('read_own_status')) return { name: 'read_own_status', arguments: {} };
  return null;
}

/** 사용자 요청에서 검색어를 뽑는다. 주제어가 없으면 기본 주제로 바꾸지 않는다. */
export function extractSearchQuery(request: string): string | null {
  const cleaned = request
    .replace(/필수교육|현황|어디까지|했나/g, ' ')
    .replace(/인정\s*과정/g, ' ')
    .replace(/찾아\s*줘|검색해\s*줘|알려\s*줘|해\s*줘/g, ' ')
    .replace(/찾아|검색|과정|진도|학습방|수강|알려|조회/g, ' ')
    .replace(/(^|\s)과(\s|$)/g, ' ')
    .replace(/[?？.!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 80) return null;
  return cleaned;
}
