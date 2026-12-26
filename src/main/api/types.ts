import type { ProviderError } from '../providers/types';

export interface ApiModelInfo {
  id: string;
  displayName: string;
}

export interface ApiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ApiToolCall {
  callId: string;
  name: string;
  arguments: string;
}

/**
 * 공급사 중립 대화 항목. assistant 항목의 providerState 는 공급사 원본 출력이며
 * 워크플로우는 열어보지 않고 같은 공급사에 그대로 돌려보낸다(store:false 의 추론 서명 보존).
 */
export type ApiTurn =
  | { role: 'user'; text: string; imagePngBase64?: string }
  | { role: 'assistant'; text: string; toolCalls: ApiToolCall[]; providerState: unknown }
  | { role: 'tool'; callId: string; name: string; output: string };

export interface ApiChatRequest {
  model: string;
  turns: ApiTurn[];
  tools?: ApiToolDefinition[];
  maxOutputTokens: number;
  /** 중단·일시정지·시간 초과 시 진행 중 모델 요청을 취소한다. */
  signal?: AbortSignal;
}

export interface ApiUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
}

export type ApiStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; call: ApiToolCall }
  | { type: 'usage'; usage: ApiUsage }
  | { type: 'completed'; text: string; toolCalls: ApiToolCall[]; providerState: unknown; usage?: ApiUsage; requestId?: string }
  | { type: 'failed'; error: ProviderError }
  | { type: 'incomplete'; reason: string; usage?: ApiUsage };

/** 업무 워크플로우가 의존하는 유일한 모델 계약. 공급사와 인증 방식을 드러내지 않는다. */
export interface ModelClient {
  listModels(): Promise<ApiModelInfo[]>;
  stream(req: ApiChatRequest): AsyncIterable<ApiStreamEvent>;
}

export class ApiKeyMissingError extends Error {
  constructor() {
    super('API Key 가 저장되어 있지 않습니다. 먼저 키를 입력하세요.');
    this.name = 'ApiKeyMissingError';
  }
}
