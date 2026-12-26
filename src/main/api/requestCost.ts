import { ApiBudgetError } from '../net/apiBudget';
import { MAX_INPUT_TOKENS, MAX_OUTPUT_TOKENS, costMicroUsd, estimateInputTokens, priceFor, priceTableFresh } from './pricing';

/** 요청 본문에서 모델과 최대 출력을 읽어 최악 비용을 계산한다. 조건을 못 맞추면 전송 전에 막는다. */
export function worstCaseForBody(body: string, now: () => Date = () => new Date()): number {
  if (!priceTableFresh(now())) {
    throw new ApiBudgetError('unknown_price', '가격표 확인일이 30일을 넘어 추론을 차단했습니다. 가격을 다시 확인해야 합니다.');
  }
  let parsed: { model?: unknown; max_output_tokens?: unknown; max_tokens?: unknown; generation_config?: { max_output_tokens?: unknown } };
  try {
    parsed = JSON.parse(body) as typeof parsed;
  } catch {
    throw new ApiBudgetError('unknown_price', '요청 본문을 해석하지 못해 추론을 차단했습니다.');
  }
  const model = typeof parsed.model === 'string' ? parsed.model : '';
  const price = priceFor(model);
  if (!price) throw new ApiBudgetError('unknown_price', `가격표에 없는 모델(${model || '없음'})은 비용을 계산할 수 없어 추론을 차단했습니다.`);
  const maxOut = parsed.max_output_tokens ?? parsed.max_tokens ?? parsed.generation_config?.max_output_tokens;
  if (typeof maxOut !== 'number' || !Number.isInteger(maxOut) || maxOut < 1 || maxOut > MAX_OUTPUT_TOKENS) {
    throw new ApiBudgetError('input_too_large', `최대 출력 토큰이 1~${MAX_OUTPUT_TOKENS} 범위가 아니어서 추론을 차단했습니다.`);
  }
  const input = estimateInputTokens(body, price);
  if (input > MAX_INPUT_TOKENS) {
    throw new ApiBudgetError('input_too_large', `입력 토큰 추정 상한(${input})이 ${MAX_INPUT_TOKENS}을 넘어 추론을 차단했습니다.`);
  }
  return costMicroUsd(price, input, maxOut, true);
}
