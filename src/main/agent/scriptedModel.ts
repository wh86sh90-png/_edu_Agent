import type { ApiChatRequest, ApiModelInfo, ApiStreamEvent, ApiToolCall, ModelClient } from '../api/types';

export interface ScriptStep {
  text?: string;
  calls?: Array<{ name: string; arguments: Record<string, unknown> | ((req: ApiChatRequest) => Record<string, unknown>) }>;
}

/**
 * 모의 모델. 미리 정한 도구 호출 순서를 재생한다. 실제 네트워크를 쓰지 않으며 호출 횟수만 센다.
 * 시나리오 시험(MOCK)과, 실제 API 비용 승인 전의 앱 내 시연에만 쓴다.
 */
export class ScriptedModelClient implements ModelClient {
  calls = 0;
  private i = 0;
  private retried = false;

  constructor(
    private readonly steps: ScriptStep[],
    private readonly retry?: { from: number; after: number },
  ) {}

  async listModels(): Promise<ApiModelInfo[]> {
    return [{ id: 'scripted-mock', displayName: '모의 모델' }];
  }

  async *stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent> {
    if (req.signal?.aborted) throw new Error('모델 호출이 취소되었습니다');
    this.calls += 1;
    if (this.retry && !this.retried && this.i === this.retry.after) {
      const last = [...req.turns].reverse().find((t) => t.role === 'tool');
      if (last && last.role === 'tool') {
        let failed = false;
        try {
          failed = typeof (JSON.parse(last.output) as { error?: unknown }).error === 'string';
        } catch {
          failed = false;
        }
        if (failed) {
          this.retried = true;
          this.i = this.retry.from;
        }
      }
    }
    const step = this.steps[this.i] ?? { text: '스크립트가 끝났습니다.' };
    this.i += 1;
    const toolCalls: ApiToolCall[] = (step.calls ?? []).map((c, n) => ({
      callId: `call-${this.i}-${n}`,
      name: c.name,
      arguments: JSON.stringify(typeof c.arguments === 'function' ? c.arguments(req) : c.arguments),
    }));
    const text = step.text ?? '';
    if (text) yield { type: 'delta', text };
    yield { type: 'completed', text, toolCalls, providerState: null };
  }
}

/** 직전 도구 결과에서 `[e12] button "수강 신청"` 형태의 참조를 찾는다. */
export function refFromLastTool(req: ApiChatRequest, role: string, namePart: string): Record<string, unknown> {
  const last = [...req.turns].reverse().find((t) => t.role === 'tool');
  let output = last && last.role === 'tool' ? last.output : '';
  try {
    const parsed = JSON.parse(output) as { elements?: string };
    if (typeof parsed.elements === 'string') output = parsed.elements;
  } catch {
    /* 원문에서 찾는다 */
  }
  const re = new RegExp(`\\[(e\\d+)\\] ${role} "[^"]*${namePart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]*"`);
  const m = re.exec(output);
  if (!m) return { ref: 'e0' };
  return { ref: m[1] };
}
