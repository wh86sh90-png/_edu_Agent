import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * 공식 API Key 연결별 호출·비용 상한. 구독 카운터(lab/inference-budget.json)와 파일을 분리한다.
 * 금액은 마이크로달러(1 USD = 1,000,000) 정수로 저장한다.
 */
export interface ApiLimits {
  /** 추론 요청 상한(실패·재실행 포함) */
  maxRequests: number;
  /** 모델 목록 등 추론이 아닌 GET 상한 */
  maxCatalogRequests: number;
  /** 예상 비용 상한(USD) */
  maxCostUsd: number;
}

export const DEFAULT_API_LIMITS: ApiLimits = { maxRequests: 8, maxCatalogRequests: 10, maxCostUsd: 0.05 };

export class ApiBudgetError extends Error {
  constructor(
    readonly kind: 'requests_exhausted' | 'cost_exhausted' | 'catalog_exhausted' | 'unreadable' | 'unknown_price' | 'input_too_large',
    message: string,
  ) {
    super(message);
    this.name = 'ApiBudgetError';
  }
}

interface Persisted {
  version: 1;
  requests: number;
  catalogRequests: number;
  /** 정산된 비용 + 아직 정산되지 않은 예약 비용 */
  costMicroUsd: number;
  inputTokens: number;
  outputTokens: number;
  /** 사용량을 확인하지 못해 예약 비용을 그대로 둔 요청 수 */
  unsettled: number;
  reservations: Record<string, number>;
}

export interface ApiBudgetStatus {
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

const EMPTY: Persisted = {
  version: 1,
  requests: 0,
  catalogRequests: 0,
  costMicroUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  unsettled: 0,
  reservations: {},
};

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function parse(raw: string): Persisted {
  const v = JSON.parse(raw) as Partial<Persisted>;
  if (
    v.version !== 1 ||
    !isCount(v.requests) ||
    !isCount(v.catalogRequests) ||
    !isCount(v.costMicroUsd) ||
    !isCount(v.inputTokens) ||
    !isCount(v.outputTokens) ||
    !isCount(v.unsettled) ||
    typeof v.reservations !== 'object' ||
    v.reservations === null ||
    !Object.values(v.reservations).every(isCount)
  ) {
    throw new Error('카운터 형식 오류');
  }
  return { ...(v as Persisted), reservations: { ...v.reservations } };
}

export const usdToMicro = (usd: number): number => Math.ceil(usd * 1_000_000);

/**
 * 전송 직전에 요청 1회와 최악 비용을 먼저 저장한 뒤에만 요청을 보낸다. 실패도 횟수에 포함한다.
 * 응답 뒤 실제 사용량으로 정산하고, 사용량을 모르면 예약 비용을 그대로 둔다.
 * 파일을 읽거나 쓸 수 없으면 요청을 막는다(fail closed).
 */
export class ApiBudget {
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private runRequests = 0;

  constructor(
    private readonly file: string,
    readonly limits: ApiLimits = DEFAULT_API_LIMITS,
    private readonly maxRunRequests: number | null = null,
  ) {}

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<Persisted> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY, reservations: {} };
      throw new ApiBudgetError('unreadable', 'API 호출 카운터를 읽지 못해 요청을 차단했습니다.');
    }
    try {
      return parse(raw);
    } catch {
      throw new ApiBudgetError('unreadable', 'API 호출 카운터가 손상되어 요청을 차단했습니다.');
    }
  }

  private async write(p: Persisted): Promise<void> {
    try {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify(p), { mode: 0o600 });
      await rename(tmp, this.file);
    } catch {
      throw new ApiBudgetError('unreadable', 'API 호출 카운터를 저장하지 못해 요청을 차단했습니다.');
    }
  }

  async status(): Promise<ApiBudgetStatus> {
    return this.serialize(async () => {
      const base = {
        maxRequests: this.limits.maxRequests,
        maxCatalogRequests: this.limits.maxCatalogRequests,
        maxCostUsd: this.limits.maxCostUsd,
      };
      try {
        const p = await this.read();
        return {
          ...base,
          readable: true,
          requests: p.requests,
          catalogRequests: p.catalogRequests,
          costUsd: p.costMicroUsd / 1_000_000,
          inputTokens: p.inputTokens,
          outputTokens: p.outputTokens,
          unsettled: p.unsettled,
        };
      } catch (e) {
        return {
          ...base,
          readable: false,
          requests: 0,
          catalogRequests: 0,
          costUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          unsettled: 0,
          error: e instanceof Error ? e.message : '카운터 오류',
        };
      }
    });
  }

  /** 추론 요청 전송 직전에 호출한다. 예약 ID 를 돌려준다. */
  reserveInference(worstCaseMicroUsd: number): Promise<string> {
    return this.serialize(async () => {
      if (!isCount(worstCaseMicroUsd)) throw new ApiBudgetError('unknown_price', '예상 비용을 계산하지 못해 요청을 차단했습니다.');
      const p = await this.read();
      if (p.requests >= this.limits.maxRequests) {
        throw new ApiBudgetError('requests_exhausted', `API 호출 상한(${this.limits.maxRequests}회)에 도달해 요청을 보내지 않았습니다.`);
      }
      if (this.maxRunRequests !== null && (!Number.isInteger(this.maxRunRequests) || this.maxRunRequests < 1 || this.runRequests >= this.maxRunRequests)) {
        throw new ApiBudgetError('requests_exhausted', `이번 시나리오의 API 호출 상한(${this.maxRunRequests}회)에 도달해 요청을 보내지 않았습니다.`);
      }
      const cap = usdToMicro(this.limits.maxCostUsd);
      if (p.costMicroUsd + worstCaseMicroUsd > cap) {
        throw new ApiBudgetError(
          'cost_exhausted',
          `예상 비용 상한($${this.limits.maxCostUsd})을 넘을 수 있어 요청을 보내지 않았습니다. (누적 $${(p.costMicroUsd / 1e6).toFixed(4)}, 이번 최악 $${(worstCaseMicroUsd / 1e6).toFixed(4)})`,
        );
      }
      this.seq += 1;
      const id = `${Date.now()}-${this.seq}`;
      await this.write({
        ...p,
        requests: p.requests + 1,
        costMicroUsd: p.costMicroUsd + worstCaseMicroUsd,
        unsettled: p.unsettled + 1,
        reservations: { ...p.reservations, [id]: worstCaseMicroUsd },
      });
      this.runRequests += 1;
      return id;
    });
  }

  /** 모델 목록 등 추론이 아닌 요청. 비용은 없지만 횟수를 제한한다. */
  reserveCatalog(): Promise<void> {
    return this.serialize(async () => {
      const p = await this.read();
      if (p.catalogRequests >= this.limits.maxCatalogRequests) {
        throw new ApiBudgetError('catalog_exhausted', `모델 목록 조회 상한(${this.limits.maxCatalogRequests}회)에 도달했습니다.`);
      }
      await this.write({ ...p, catalogRequests: p.catalogRequests + 1 });
    });
  }

  /** 실제 사용량으로 정산한다. 저장에 실패하면 예약 비용이 그대로 남는다(더 보수적). */
  settle(id: string, actualMicroUsd: number, usage: { inputTokens: number; outputTokens: number }): Promise<void> {
    return this.serialize(async () => {
      const p = await this.read();
      const reserved = p.reservations[id];
      if (reserved === undefined) return;
      const reservations = { ...p.reservations };
      delete reservations[id];
      await this.write({
        ...p,
        costMicroUsd: Math.max(0, p.costMicroUsd - reserved + Math.max(0, Math.ceil(actualMicroUsd))),
        inputTokens: p.inputTokens + Math.max(0, usage.inputTokens),
        outputTokens: p.outputTokens + Math.max(0, usage.outputTokens),
        unsettled: Math.max(0, p.unsettled - 1),
        reservations,
      });
    });
  }
}
