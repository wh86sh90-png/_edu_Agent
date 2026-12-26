import type { ResponseInputItem, ToolDefinition } from '../types';

/**
 * 문서(Preview limitations, 확인일 2026-12-26)가 지원하지 않는다고 명시한 요청 필드.
 * 요청 빌더가 이 필드들을 거부한다.
 */
export const FORBIDDEN_BODY_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
  'previous_response_id',
] as const;

export class RequestBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestBuildError';
  }
}

/**
 * Tool 정의 형식 변형.
 * 문서는 "function/custom tool 은 namespace 로 묶거나 additional_tools 입력 아이템으로 제공"이라고만 서술하며
 * JSON 스키마를 제시하지 않는다. 아래 두 변형의 필드 구성은 **가정**이며 LIVE 실측(U-1)으로 확정해야 한다.
 */
export type ToolVariant = 'namespace' | 'additional_tools';

export interface BuildInput {
  model: string;
  input: ResponseInputItem[];
  instructions?: string;
  tools?: ToolDefinition[];
  toolVariant?: ToolVariant;
  extra?: Record<string, unknown>;
}

function toFunctionTool(t: ToolDefinition) {
  return { type: 'function', name: t.name, description: t.description, parameters: t.parameters };
}

export function buildResponsesRequest(b: BuildInput): Record<string, unknown> {
  if (!b.model) throw new RequestBuildError('model 이 필요합니다');
  for (const item of b.input) {
    if ('role' in item && (item.role as string) === 'system') {
      throw new RequestBuildError("role:'system' 입력 아이템은 거부됩니다. instructions 또는 developer 메시지를 사용하세요");
    }
  }
  const body: Record<string, unknown> = {
    model: b.model,
    input: [...b.input],
    store: false,
    stream: true,
  };
  if (b.instructions) body.instructions = b.instructions;
  if (b.tools?.length) {
    const variant = b.toolVariant ?? 'namespace';
    if (variant === 'namespace') {
      body.tools = [{ type: 'namespace', name: 'edu_lab_tools', tools: b.tools.map(toFunctionTool) }];
    } else {
      (body.input as unknown[]).unshift({ type: 'additional_tools', tools: b.tools.map(toFunctionTool) });
    }
  }
  if (b.extra) {
    for (const [k, v] of Object.entries(b.extra)) {
      if ((FORBIDDEN_BODY_FIELDS as readonly string[]).includes(k)) {
        throw new RequestBuildError(`이 흐름에서 지원되지 않는 필드: ${k}`);
      }
      if (k === 'store' || k === 'stream') throw new RequestBuildError(`${k} 는 고정값입니다 (store:false, stream:true)`);
      body[k] = v;
    }
  }
  return body;
}
