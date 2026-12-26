import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** 모델 추론(POST /v1/responses) 호출 상한. 사용자 승인 범위: 기본 5회, 도구 스키마 거부가 실제로 발생한 경우에만 7회. */
export const BASE_INFERENCE_LIMIT = 5;
export const EXTENDED_INFERENCE_LIMIT = 7;

export type ToolVariantName = 'namespace' | 'additional_tools';
const TOOL_VARIANTS: readonly ToolVariantName[] = ['namespace', 'additional_tools'];

export class InferenceBudgetError extends Error {
  constructor(
    readonly kind: 'exhausted' | 'unreadable',
    message: string,
  ) {
    super(message);
    this.name = 'InferenceBudgetError';
  }
}

export interface BudgetStatus {
  readable: boolean;
  used: number;
  limit: number;
  remaining: number;
  /** 도구 스키마 거부가 발생해 상한이 7회로 열렸는지 */
  extended: boolean;
  rejectedToolVariants: ToolVariantName[];
  error?: string;
}

/** 카운터 파일 내용: 횟수와 변형 이름만 저장한다(토큰, 계정 정보, 프롬프트, 응답 없음). */
interface Persisted {
  version: 1;
  used: number;
  rejectedToolVariants: ToolVariantName[];
}

const EMPTY: Persisted = { version: 1, used: 0, rejectedToolVariants: [] };

function limitFor(p: Persisted): number {
  return p.rejectedToolVariants.includes('namespace') ? EXTENDED_INFERENCE_LIMIT : BASE_INFERENCE_LIMIT;
}

function parse(raw: string): Persisted {
  const v = JSON.parse(raw) as Partial<Persisted>;
  if (v.version !== 1 || typeof v.used !== 'number' || !Number.isInteger(v.used) || v.used < 0 || !Array.isArray(v.rejectedToolVariants)) {
    throw new Error('카운터 형식 오류');
  }
  const rejected = v.rejectedToolVariants;
  if (!rejected.every((x) => (TOOL_VARIANTS as readonly unknown[]).includes(x))) throw new Error('카운터 형식 오류');
  return { version: 1, used: v.used, rejectedToolVariants: [...new Set(rejected)] };
}

/**
 * 재시작 후에도 이어지는 추론 호출 카운터. 전송 직전에 먼저 증가시켜 저장한 뒤에만 요청을 보낸다(실패·재시도도 모두 포함).
 * 파일이 없으면 최초 실행으로 보고, 있으나 읽거나 쓸 수 없으면 추론을 막는다(fail closed).
 */
export class InferenceBudget {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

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
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY, rejectedToolVariants: [] };
      throw new InferenceBudgetError('unreadable', '추론 호출 카운터를 읽지 못해 추론을 차단했습니다.');
    }
    try {
      return parse(raw);
    } catch {
      throw new InferenceBudgetError('unreadable', '추론 호출 카운터가 손상되어 추론을 차단했습니다.');
    }
  }

  private async write(p: Persisted): Promise<void> {
    try {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify(p), { mode: 0o600 });
      await rename(tmp, this.file);
    } catch {
      throw new InferenceBudgetError('unreadable', '추론 호출 카운터를 저장하지 못해 추론을 차단했습니다.');
    }
  }

  async status(): Promise<BudgetStatus> {
    return this.serialize(async () => {
      try {
        const p = await this.read();
        const limit = limitFor(p);
        return {
          readable: true,
          used: p.used,
          limit,
          remaining: Math.max(0, limit - p.used),
          extended: limit === EXTENDED_INFERENCE_LIMIT,
          rejectedToolVariants: p.rejectedToolVariants,
        };
      } catch (e) {
        return {
          readable: false,
          used: 0,
          limit: BASE_INFERENCE_LIMIT,
          remaining: 0,
          extended: false,
          rejectedToolVariants: [],
          error: e instanceof Error ? e.message : '카운터 오류',
        };
      }
    });
  }

  /** 추론 요청 1건을 전송하기 직전에 호출한다. 상한이면 요청 없이 오류를 던진다. */
  reserve(): Promise<void> {
    return this.serialize(async () => {
      const p = await this.read();
      const limit = limitFor(p);
      if (p.used >= limit) {
        throw new InferenceBudgetError('exhausted', `추론 호출 상한(${limit}회)에 도달해 요청을 보내지 않았습니다. (사용 ${p.used}/${limit})`);
      }
      await this.write({ ...p, used: p.used + 1 });
    });
  }

  /** 도구 스키마 변형이 거부된 사실을 기록한다. 변형 A(namespace) 거부만 상한을 7회로 연다. 저장에 실패하면 false(상한은 열리지 않음). */
  recordToolSchemaRejection(variant: ToolVariantName): Promise<boolean> {
    return this.serialize(async () => {
      try {
        const p = await this.read();
        if (p.rejectedToolVariants.includes(variant)) return true;
        await this.write({ ...p, rejectedToolVariants: [...p.rejectedToolVariants, variant] });
        return true;
      } catch {
        return false;
      }
    });
  }
}
