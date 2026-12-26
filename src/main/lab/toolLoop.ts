import type { ModelProvider, ResponseInputItem } from '../providers/types';
import type { ToolVariant } from '../providers/openai-chatgpt/responsesRequest';
import { getTrainingProgress, TRAINING_PROGRESS_TOOL } from '../tools/trainingProgress';

export interface ToolLoopResult {
  finalText: string;
  toolCalls: Array<{ name: string; arguments: string }>;
  turns: number;
}

type StreamingProvider = Pick<ModelProvider, 'stream'> & {
  stream(req: Parameters<ModelProvider['stream']>[0], opts?: { toolVariant?: ToolVariant }): ReturnType<ModelProvider['stream']>;
};

export class ToolLoopStreamError extends Error {
  constructor(
    readonly kind: 'failed' | 'incomplete',
    readonly code: string,
    readonly param?: string,
    readonly detail?: string,
  ) {
    super(kind === 'failed' ? `스트림 실패: ${code}` : `스트림 미완료: ${code}`);
    this.name = 'ToolLoopStreamError';
  }
}

/** 가상 진도율 도구를 사용하는 2턴 이내 도구 호출 루프. 최대 반복 횟수를 제한한다. */
export async function runTrainingProgressToolLoop(
  provider: StreamingProvider,
  p: { model: string; prompt: string; toolVariant?: ToolVariant; maxTurns?: number },
): Promise<ToolLoopResult> {
  const maxTurns = p.maxTurns ?? 2;
  const input: ResponseInputItem[] = [{ role: 'user', content: p.prompt }];
  const toolCalls: ToolLoopResult['toolCalls'] = [];
  for (let turn = 1; turn <= maxTurns; turn += 1) {
    let pending: Array<{ callId: string; name: string; arguments: string }> = [];
    let text = '';
    let completed = false;
    for await (const ev of provider.stream(
      { model: p.model, input, tools: [TRAINING_PROGRESS_TOOL] },
      p.toolVariant ? { toolVariant: p.toolVariant } : {},
    )) {
      if (ev.type === 'tool_call') pending.push({ callId: ev.callId, name: ev.name, arguments: ev.arguments });
      else if (ev.type === 'completed') {
        text = ev.text;
        completed = true;
      } else if (ev.type === 'failed') throw new ToolLoopStreamError('failed', ev.code, ev.param, ev.detail);
      else if (ev.type === 'incomplete') throw new ToolLoopStreamError('incomplete', ev.reason);
    }
    if (!completed) throw new Error('response.completed 없이 종료되었습니다');
    if (pending.length === 0) return { finalText: text, toolCalls, turns: turn };
    for (const call of pending) {
      toolCalls.push({ name: call.name, arguments: call.arguments });
      let output: string;
      if (call.name !== TRAINING_PROGRESS_TOOL.name) {
        output = JSON.stringify({ error: 'unknown_tool' });
      } else {
        try {
          output = JSON.stringify(getTrainingProgress(JSON.parse(call.arguments)));
        } catch (e) {
          output = JSON.stringify({ error: (e as Error).message });
        }
      }
      input.push({ type: 'function_call', call_id: call.callId, name: call.name, arguments: call.arguments });
      input.push({ type: 'function_call_output', call_id: call.callId, output });
    }
    pending = [];
  }
  throw new Error(`도구 호출 루프가 ${maxTurns}턴 안에 끝나지 않았습니다`);
}
