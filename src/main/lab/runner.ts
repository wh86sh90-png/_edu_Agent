import type { ResultRow, RunKind, RunOutput } from '../../shared/ipc';
import type { Evidence } from '../../shared/types';
import { InferenceBudgetError, type BudgetStatus, type InferenceBudget, type ToolVariantName } from '../net/inferenceBudget';
import { ProviderHttpError } from '../core/errors';
import type { CredentialSession, InferenceClient, ProviderError, StreamRequest } from '../providers/types';
import { makeBarChartPngDataUrl } from './syntheticImage';
import { runTrainingProgressToolLoop, ToolLoopStreamError } from './toolLoop';
import type { ResultStore } from './results';

/** 구독 모듈이 도구 스키마 변형을 자기 요청에 넣을 때 쓰는 선택 계약. 러너는 변형의 요청 형식을 모른다. */
type ToolInference = InferenceClient & {
  setToolVariant?(variant: ToolVariantName): void;
};

export interface RunnerDeps {
  /** 로그인·세션·사용량. 추론 호출과 분리한다. */
  session: CredentialSession;
  /** 모델 목록과 추론. 인증 방식을 모른다. */
  inference: ToolInference;
  results: ResultStore;
  /** 공식 엔드포인트를 쓰는 앱 실행은 LIVE, 모의 서버를 쓰는 테스트는 MOCK */
  evidence: Extract<Evidence, 'LIVE' | 'MOCK'>;
  processStartedAt: number;
  /** 추론 호출 카운터. 도구 스키마 거부 사실의 기록과 변형 B 허용 여부 판단에 쓴다(호출 차단은 guarded fetch 가 담당). */
  budget: InferenceBudget;
  /** 사용자가 환경변수로 명시한 모델 슬러그. 목록에 없으면 오류이며 다른 모델로 대체하지 않는다. */
  preferredModel?: string;
}

export interface ModelState {
  available: string[];
  selected: string | null;
}

interface Failure {
  code: string;
  status?: number;
  param?: string;
  detail?: string;
  requestId?: string;
}

interface Outcome {
  text: string;
  deltas: number;
  done: boolean;
  failure?: Failure;
  incompleteReason?: string;
}

const USAGE_LIMIT_CODE = 'subscription_sharing_usage_limit_exceeded';
const TOOL_PARAM_RE = /tool|namespace|additional|function/i;
const SCHEMA_REJECTION_CODES = new Set([
  'subscription_sharing_unsupported_capability',
  'invalid_request_error',
  'invalid_request',
  'unsupported_parameter',
  'unknown_parameter',
  'invalid_value',
]);

function fromProviderError(n: ProviderError): Failure {
  return {
    code: n.code ?? (n.status !== undefined ? `http_${n.status}` : 'unknown_error'),
    ...(n.status !== undefined ? { status: n.status } : {}),
    ...(n.param ? { param: n.param } : {}),
    ...(n.detail ? { detail: n.detail } : {}),
    ...(n.requestId ? { requestId: n.requestId } : {}),
  };
}

export function describeFailure(f: Failure): string {
  const parts = [`오류 코드=${f.code}`];
  if (f.status !== undefined) parts.push(`HTTP ${f.status}`);
  if (f.param) parts.push(`param=${f.param}`);
  if (f.detail) parts.push(`사유=${f.detail}`);
  if (f.requestId) parts.push(`요청 ID=${f.requestId}`);
  return parts.join(', ');
}

/** 도구 스키마 자체가 거부된 것으로 볼 수 있는 실패인지. 모델/한도/인증 문제로 인한 실패는 상한 확장 근거가 아니다. */
export function isToolSchemaRejection(f: Failure): boolean {
  if (f.code === USAGE_LIMIT_CODE || f.status === 401 || f.status === 403 || f.status === 429 || (f.status !== undefined && f.status >= 500)) return false;
  const rejected = SCHEMA_REJECTION_CODES.has(f.code) || f.status === 400 || f.status === 422;
  if (!rejected) return false;
  return f.param === undefined || TOOL_PARAM_RE.test(f.param);
}

const isUsageLimit = (f: Failure): boolean => f.code === USAGE_LIMIT_CODE || f.status === 429;

/**
 * 실행 1회당 요청 수를 의도적으로 작게 유지한다.
 * models=GET 1, text=1, stream=1, image=1, tools(변형 A)=2(도구 결과 회신 포함). 재시도·반복 호출 없음.
 * 추론 횟수 상한(5회, 도구 스키마 거부 시 7회)은 guarded fetch 의 InferenceBudget 이 전송 직전에 강제한다.
 */
export class LabRunner {
  private listed: string[] = [];
  private selected: string | null = null;
  private usageLock: string | null = null;

  constructor(private readonly d: RunnerDeps) {}

  getModelState(): ModelState {
    return { available: [...this.listed], selected: this.selected };
  }

  selectModel(slug: unknown): ModelState {
    if (typeof slug !== 'string' || !this.listed.includes(slug)) {
      throw new Error('목록에 없는 모델입니다. 먼저 모델 목록을 조회하고 그 안에서 선택하세요');
    }
    this.selected = slug;
    return this.getModelState();
  }

  private async loadModels(): Promise<void> {
    const models = await this.d.inference.listModels();
    this.listed = models.map((m) => m.slug);
    if (this.selected && !this.listed.includes(this.selected)) this.selected = null;
  }

  private applyPreferred(): void {
    const wanted = this.d.preferredModel;
    if (wanted) {
      if (!this.listed.includes(wanted)) throw new Error('지정한 모델(AI_LAB_MODEL)이 사용 가능한 모델 목록에 없습니다');
      this.selected = wanted;
    }
  }

  private async refreshModels(): Promise<void> {
    await this.loadModels();
    this.applyPreferred();
  }

  /** 모델은 사용자가 명시적으로 고른 경우에만 쓴다. 자동 선택은 하지 않는다. */
  private async requireModel(): Promise<string> {
    if (!this.selected && this.d.preferredModel) await this.refreshModels();
    if (!this.selected) throw new Error('추론 전에 모델을 직접 선택해야 합니다. "2 모델 목록"을 실행한 뒤 목록에서 모델을 고르세요');
    return this.selected;
  }

  private assertNotUsageLocked(): void {
    if (this.usageLock) {
      throw new Error(`사용 한도 오류(${this.usageLock}) 이후 추론을 차단했습니다. 앱을 재시작하기 전에 chatgpt.com/settings/usage 를 확인하세요`);
    }
  }

  private noteFailure(f: Failure): void {
    if (isUsageLimit(f)) this.usageLock = f.code;
  }

  private async consume(model: string, input: StreamRequest['input']): Promise<Outcome> {
    this.assertNotUsageLocked();
    const out: Outcome = { text: '', deltas: 0, done: false };
    try {
      for await (const ev of this.d.inference.stream({ model, input })) {
        if (ev.type === 'delta') out.deltas += 1;
        else if (ev.type === 'completed') {
          out.done = true;
          out.text = ev.text;
        } else if (ev.type === 'failed') {
          out.failure = {
            code: ev.code,
            ...(ev.param ? { param: ev.param } : {}),
            ...(ev.detail ? { detail: ev.detail } : {}),
            ...(ev.requestId ? { requestId: ev.requestId } : {}),
          };
        } else if (ev.type === 'incomplete') out.incompleteReason = ev.reason;
      }
    } catch (e) {
      if (!(e instanceof ProviderHttpError)) throw e;
      out.failure = fromProviderError(e.normalized);
    }
    if (out.failure) this.noteFailure(out.failure);
    return out;
  }

  private failureNote(o: Outcome): string {
    if (o.failure) return `실패: ${describeFailure(o.failure)}`;
    if (o.incompleteReason) return `미완료: ${o.incompleteReason}`;
    return '';
  }

  async signIn(): Promise<ResultRow> {
    const s = await this.d.session.signIn();
    const ok = s.connected && s.planUsageEnabled;
    return this.d.results.record(
      1,
      ok ? 'PASS' : 'FAIL',
      this.d.evidence,
      ok ? '공식 OAuth 로그인 및 플랜 사용 scope 부여 확인' : `연결됨=${s.connected}, 플랜 사용 scope=${s.planUsageEnabled}`,
    );
  }

  async signOut(): Promise<ResultRow> {
    const r = await this.d.session.signOut();
    const session = await this.d.session.getSession();
    const ok = r.localCleared && !session.connected;
    const status = ok && r.remoteRevocation === 'confirmed' ? 'PASS' : 'FAIL';
    return this.d.results.record(8, status, this.d.evidence, `로컬 삭제=${r.localCleared}, 원격 폐기=${r.remoteRevocation}`);
  }

  async run(kind: RunKind): Promise<RunOutput> {
    switch (kind) {
      case 'models': {
        let preferredError = '';
        await this.loadModels();
        try {
          this.applyPreferred();
        } catch (e) {
          preferredError = (e as Error).message;
        }
        const row = await this.d.results.record(2, this.listed.length > 0 ? 'PASS' : 'FAIL', this.d.evidence, `표시 가능 모델 ${this.listed.length}개`);
        const guide = this.selected ? `선택된 모델: ${this.selected}` : '추론을 실행하려면 아래 목록에서 모델을 직접 선택하세요.';
        return { summary: `${this.listed.join(', ') || '(없음)'}\n${preferredError || guide}`, row };
      }
      case 'text': {
        const model = await this.requireModel();
        const o = await this.consume(model, [{ role: 'user', content: '정확히 OK-M0 라고만 답하세요.' }]);
        const ok = o.done && o.text.includes('OK-M0');
        const extra = this.failureNote(o);
        const row = await this.d.results.record(
          3,
          ok ? 'PASS' : 'FAIL',
          this.d.evidence,
          `완료=${o.done}, 기대 문자열 포함=${o.text.includes('OK-M0')}${extra ? `, ${extra}` : ''}`,
        );
        return { summary: extra ? `${extra}` : o.text, row };
      }
      case 'stream': {
        const model = await this.requireModel();
        const o = await this.consume(model, [{ role: 'user', content: '1부터 5까지 숫자를 쉼표로 구분해 한 줄로 쓰세요.' }]);
        const extra = this.failureNote(o);
        const row = await this.d.results.record(
          4,
          o.done && o.deltas >= 2 ? 'PASS' : 'FAIL',
          this.d.evidence,
          `delta ${o.deltas}개, completed=${o.done}${extra ? `, ${extra}` : ''}`,
        );
        return { summary: extra ? extra : `delta ${o.deltas}개`, row };
      }
      case 'image': {
        const model = await this.requireModel();
        const o = await this.consume(model, [
          {
            role: 'user',
            content: [
              { type: 'input_text', text: '이 막대 차트에서 가장 높은 막대의 색을 한 단어로 답하세요.' },
              { type: 'input_image', image_url: makeBarChartPngDataUrl() },
            ],
          },
        ]);
        const correct = /빨강|빨간|red/i.test(o.text);
        const extra = this.failureNote(o);
        const row = await this.d.results.record(
          5,
          o.done && correct ? 'PASS' : 'FAIL',
          this.d.evidence,
          `완료=${o.done}, 기대 답(빨강) 포함=${correct}${extra ? `, ${extra}` : ''}`,
        );
        return { summary: extra ? extra : o.text, row };
      }
      case 'tools':
        return this.runTools('namespace');
      case 'tools_b':
        return this.runTools('additional_tools');
      case 'persistence': {
        const s = await this.d.session.getSession();
        const prev = this.d.results.get(1);
        const earlier = prev?.at ? Date.parse(prev.at) < this.d.processStartedAt : false;
        if (!s.connected) {
          const row = await this.d.results.record(7, 'FAIL', this.d.evidence, '재시작 후 세션 없음');
          return { summary: '세션 없음', row };
        }
        if (!earlier) {
          return { summary: '이번 실행 이전에 로그인한 기록이 없어 재시작 검증으로 인정하지 않습니다. 앱을 종료한 뒤 다시 실행해 이 버튼을 누르세요.' };
        }
        const row = await this.d.results.record(7, 'PASS', this.d.evidence, '이전 실행의 로그인 세션이 재시작 후에도 유지됨');
        return { summary: '세션 유지 확인', row };
      }
      case 'usage': {
        const u = await this.d.session.usageInfo();
        const row = await this.d.results.record(9, 'NOT_TESTED', 'MANUAL', `${u.note}${u.manageUrl ? ` (${u.manageUrl})` : ''}`);
        return { summary: u.note, row };
      }
    }
  }

  private async runTools(variant: ToolVariantName): Promise<RunOutput> {
    const label = variant === 'namespace' ? 'A(namespace)' : 'B(additional_tools)';
    const before: BudgetStatus = await this.d.budget.status();
    const aRejected = before.rejectedToolVariants.includes('namespace');
    if (variant === 'namespace' && aRejected) {
      throw new Error('도구 스키마 변형 A 는 이미 거부되었습니다. 같은 요청을 반복하지 말고 "6B 도구 호출(변형 B)"을 사용하세요');
    }
    if (variant === 'additional_tools') {
      if (!aRejected) throw new Error('변형 B 는 변형 A 가 스키마 문제로 거부된 뒤에만 실행할 수 있습니다');
      if (before.rejectedToolVariants.includes('additional_tools')) throw new Error('변형 B 도 이미 거부되었습니다. 추가 시도 없이 결과를 기록하세요');
    }
    const model = await this.requireModel();
    this.assertNotUsageLocked();
    this.d.inference.setToolVariant?.(variant);

    let status: 'PASS' | 'FAIL';
    let note: string;
    let summary: string;
    let failure: Failure | undefined;
    try {
      const r = await runTrainingProgressToolLoop(this.d.inference, {
        model,
        prompt: '직원 EMP-0001 의 SAFETY-101 과정 진도율을 도구로 조회해 알려주세요.',
      });
      status = r.toolCalls.length > 0 && /72/.test(r.finalText) ? 'PASS' : 'FAIL';
      note = `변형 ${label}: 도구 호출 ${r.toolCalls.length}회, 최종 응답에 72 포함=${/72/.test(r.finalText)}`;
      summary = r.finalText;
    } catch (e) {
      if (e instanceof InferenceBudgetError) throw e;
      if (e instanceof ProviderHttpError) failure = fromProviderError(e.normalized);
      else if (e instanceof ToolLoopStreamError) {
        failure = {
          code: e.code,
          ...(e.param ? { param: e.param } : {}),
          ...(e.detail ? { detail: e.detail } : {}),
        };
      }
      status = 'FAIL';
      note = failure ? `변형 ${label} 실패: ${describeFailure(failure)}` : `변형 ${label} 도구 호출 실패: ${(e as Error).message}`;
      summary = note;
    }

    if (failure) {
      this.noteFailure(failure);
      if (isToolSchemaRejection(failure)) {
        const saved = await this.d.budget.recordToolSchemaRejection(variant);
        const after = await this.d.budget.status();
        summary += saved
          ? variant === 'namespace'
            ? `\n도구 스키마 거부로 기록했습니다. 변형 B 를 실행할 수 있으며 추론 상한이 ${after.limit}회로 열렸습니다(사용 ${after.used}, 남은 ${after.remaining}).`
            : '\n변형 B 도 거부되었습니다. 추가 시도 없이 사유를 확인하세요.'
          : '\n거부 사실을 저장하지 못해 상한을 열지 않았습니다.';
      }
    }
    const row = await this.d.results.record(6, status, this.d.evidence, note);
    return { summary, row };
  }
}
