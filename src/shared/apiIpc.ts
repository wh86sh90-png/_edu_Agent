export interface ApiBudgetView {
  readable: boolean;
  requests: number;
  maxRequests: number;
  catalogRequests: number;
  maxCatalogRequests: number;
  costUsd: number;
  maxCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  unsettled: number;
  error?: string;
}

export const API_IPC = {
  env: 'api:env',
  saveKey: 'api:save-key',
  deleteKey: 'api:delete-key',
  listModels: 'api:list-models',
  selectModel: 'api:select-model',
  run: 'api:run',
  results: 'api:results',
} as const;

export type ApiVendorId = 'openai' | 'anthropic' | 'gemini';
export type ApiRunKind = 'text' | 'stream' | 'image' | 'tools';

export interface ApiConnectionView {
  id: ApiVendorId;
  label: string;
  recommendedModel: string;
  consoleUrl: string;
  note: string;
  gateOpen: boolean;
  key: { saved: boolean; savedAt?: string };
  models: { available: string[]; priced: string[]; selected: string | null };
  budget: ApiBudgetView;
}

export interface ApiEnv {
  gateEnv: string;
  connections: ApiConnectionView[];
}

/** 모의(MOCK)와 실서버(LIVE) 결과를 구분해 저장한다. */
export interface ApiResultRow {
  vendor: ApiVendorId;
  kind: ApiRunKind | 'models';
  ok: boolean;
  evidence: 'MOCK' | 'LIVE';
  summary: string;
  requests: number;
  model: string | null;
  at: string;
}
