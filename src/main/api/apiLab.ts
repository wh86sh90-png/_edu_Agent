import { ProviderHttpError } from '../core/errors';
import { getTrainingProgress, TRAINING_PROGRESS_TOOL } from '../tools/trainingProgress';
import { makeBarChartPngDataUrl } from '../lab/syntheticImage';
import { MAX_OUTPUT_TOKENS, priceFor } from './pricing';
import type { ApiChatRequest, ApiStreamEvent, ApiTurn, ApiUsage, ModelClient } from './types';

export type ApiRunKind = 'text' | 'stream' | 'image' | 'tools';

export interface ApiRunResult {
  kind: ApiRunKind;
  ok: boolean;
  summary: string;
  deltas: number;
  requests: number;
  usage?: ApiUsage;
}

interface Collected {
  text: string;
  deltas: number;
  toolCalls: Array<{ callId: string; name: string; arguments: string }>;
  providerState: unknown;
  usage?: ApiUsage;
  failure?: string;
}

function describe(e: ProviderHttpError): string {
  const n = e.normalized;
  const parts = [n.code ? `code=${n.code}` : '', n.status !== undefined ? `HTTP ${n.status}` : '', n.param ? `param=${n.param}` : '', n.detail ? `사유=${n.detail}` : '', n.requestId ? `요청 ID=${n.requestId}` : ''].filter(Boolean);
  return parts.length ? `${n.message} (${parts.join(', ')})` : n.message;
}

const BLOCK_CODES = new Set(['ApiBudgetError', 'ApiGateClosedError', 'NetworkPolicyError', 'api_key_missing']);

async function collect(client: ModelClient, req: ApiChatRequest): Promise<Collected> {
  const out: Collected = { text: '', deltas: 0, toolCalls: [], providerState: undefined };
  try {
    for await (const ev of client.stream(req) as AsyncIterable<ApiStreamEvent>) {
      if (ev.type === 'delta') out.deltas += 1;
      else if (ev.type === 'completed') {
        out.text = ev.text;
        out.toolCalls = ev.toolCalls;
        out.providerState = ev.providerState;
        if (ev.usage) out.usage = ev.usage;
      } else if (ev.type === 'failed') out.failure = describe(new ProviderHttpError(ev.error));
      else if (ev.type === 'incomplete') out.failure = `미완료: ${ev.reason}`;
    }
  } catch (e) {
    // 전송 전 차단(상한·게이트·카운터)은 실패 결과가 아니라 호출자에게 그대로 알린다.
    if (e instanceof ProviderHttpError && BLOCK_CODES.has(e.normalized.code ?? '')) throw e;
    if (e instanceof ProviderHttpError) out.failure = describe(e);
    else throw e;
  }
  if (!out.failure && !out.text && out.toolCalls.length === 0) out.failure = '완료 이벤트를 받지 못했습니다';
  return out;
}

function addUsage(a: ApiUsage | undefined, b: ApiUsage | undefined): ApiUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
}

/**
 * 공급사 중립 검증 실행. 공급사·인증 방식·과금 경로를 모른다.
 * 자동 재시도는 하지 않으며, 실패한 요청도 전송 계층의 카운터에 포함된다.
 */
export class ApiLab {
  private listed: ApiModelInfoIds = [];
  private selected: string | null = null;
  private limitLock: string | null = null;

  constructor(
    private readonly client: ModelClient,
    private readonly budget: RequestCounter,
  ) {}

  modelState(): { available: string[]; selected: string | null; priced: string[] } {
    return { available: [...this.listed], selected: this.selected, priced: this.listed.filter((m) => priceFor(m) !== undefined) };
  }

  async listModels(): Promise<string[]> {
    const models = await this.client.listModels();
    this.listed = models.map((m) => m.id);
    if (this.selected && !this.listed.includes(this.selected)) this.selected = null;
    return [...this.listed];
  }

  /** 모델은 사용자가 명시적으로 고른 경우에만 쓴다. 가격표에 없는 모델은 고를 수 없다. */
  selectModel(id: unknown): void {
    if (typeof id !== 'string' || !this.listed.includes(id)) throw new Error('목록에 없는 모델입니다. 먼저 모델 목록을 조회하세요.');
    if (!priceFor(id)) throw new Error('가격표에 없는 모델은 비용을 계산할 수 없어 선택할 수 없습니다.');
    this.selected = id;
  }

  private requireModel(): string {
    if (this.limitLock) throw new Error(`한도·결제 오류(${this.limitLock}) 이후 추론을 차단했습니다. 공급사 콘솔을 확인하세요.`);
    if (!this.selected) throw new Error('추론 전에 모델을 직접 선택해야 합니다.');
    return this.selected;
  }

  private note(c: Collected): void {
    if (c.failure && /한도|잔액|결제/.test(c.failure)) this.limitLock = c.failure.slice(0, 80);
  }

  async run(kind: ApiRunKind): Promise<ApiRunResult> {
    const model = this.requireModel();
    const before = (await this.budget.status()).requests;
    const base = { model, maxOutputTokens: MAX_OUTPUT_TOKENS };
    let result: Omit<ApiRunResult, 'requests'>;
    if (kind === 'tools') {
      result = await this.runTools(base);
    } else {
      const turns: ApiTurn[] =
        kind === 'image'
          ? [{ role: 'user', text: '이 막대 차트에서 가장 높은 막대의 색을 한 단어로 답하세요.', imagePngBase64: makeBarChartPngDataUrl().split(',')[1] ?? '' }]
          : [{ role: 'user', text: kind === 'text' ? '정확히 OK-M0 라고만 답하세요.' : '1부터 5까지 숫자를 쉼표로 구분해 한 줄로 쓰세요.' }];
      const c = await collect(this.client, { ...base, turns });
      this.note(c);
      const ok = !c.failure && (kind === 'text' ? c.text.includes('OK-M0') : kind === 'image' ? /빨강|빨간|red/i.test(c.text) : c.deltas >= 2);
      result = { kind, ok, summary: c.failure ?? (kind === 'stream' ? `delta ${c.deltas}개` : c.text), deltas: c.deltas, ...(c.usage ? { usage: c.usage } : {}) };
    }
    const after = (await this.budget.status()).requests;
    return { ...result, requests: after - before };
  }

  /** 가상 진도율 도구를 쓰는 2턴 이내 도구 호출 루프 */
  private async runTools(base: { model: string; maxOutputTokens: number }): Promise<Omit<ApiRunResult, 'requests'>> {
    const turns: ApiTurn[] = [{ role: 'user', text: '직원 EMP-0001 의 SAFETY-101 과정 진도율을 도구로 조회해 알려주세요.' }];
    let usage: ApiUsage | undefined;
    let calls = 0;
    for (let turn = 1; turn <= 2; turn += 1) {
      const c = await collect(this.client, { ...base, turns, tools: [TRAINING_PROGRESS_TOOL] });
      usage = addUsage(usage, c.usage);
      this.note(c);
      if (c.failure) return { kind: 'tools', ok: false, summary: c.failure, deltas: c.deltas, ...(usage ? { usage } : {}) };
      if (c.toolCalls.length === 0) {
        const ok = calls > 0 && /72/.test(c.text);
        return { kind: 'tools', ok, summary: c.text, deltas: c.deltas, ...(usage ? { usage } : {}) };
      }
      turns.push({ role: 'assistant', text: c.text, toolCalls: c.toolCalls, providerState: c.providerState });
      for (const call of c.toolCalls) {
        calls += 1;
        let output: string;
        try {
          output = call.name === TRAINING_PROGRESS_TOOL.name ? JSON.stringify(getTrainingProgress(JSON.parse(call.arguments))) : JSON.stringify({ error: 'unknown_tool' });
        } catch (e) {
          output = JSON.stringify({ error: (e as Error).message });
        }
        turns.push({ role: 'tool', callId: call.callId, name: call.name, output });
      }
    }
    return { kind: 'tools', ok: false, summary: '도구 호출 루프가 2턴 안에 끝나지 않았습니다', deltas: 0, ...(usage ? { usage } : {}) };
  }
}

type ApiModelInfoIds = string[];

/** 워크플로우가 요청 수를 확인하는 데 필요한 최소 계약 */
export interface RequestCounter {
  status(): Promise<{ requests: number }>;
}
