/**
 * 공식 API 가격표(표준 요금, 1M 토큰당 USD). 확인일 2026-12-31.
 * 출처: https://platform.openai.com/docs/pricing , https://developers.openai.com/api/docs/pricing.md ,
 *       https://platform.claude.com/docs/en/about-claude/pricing , https://aistudio.google.com/docs/pricing.md
 * 가격표에 없는 모델은 추론을 막는다. 실서버 실행 직전에 가격을 다시 확인한다.
 * 2026-12-31 재확인: gpt-6-luna Standard short 입력 $0.10, 출력 $0.50, 캐시 쓰기 $0.125. 코드 단가와 같다.
 */
export const PRICE_CHECKED_AT = '2026-12-31';
export const PRICE_MAX_AGE_DAYS = 30;

export interface ModelPrice {
  /** 입력 1M 토큰당 USD. 최악 계산에는 캐시 쓰기 단가를 쓴다. */
  inputWorst: number;
  input: number;
  output: number;
  /** 이미지 1장당 최악 입력 토큰 */
  imageTokensWorst: number;
}

export const PRICE_TABLE: Readonly<Record<string, ModelPrice>> = {
  // OpenAI: 캐시 쓰기 $0.125
  'gpt-6-luna': { input: 0.1, inputWorst: 0.125, output: 0.5, imageTokensWorst: 8 },
  'gpt-6.1-terra': { input: 1, inputWorst: 1.25, output: 5, imageTokensWorst: 8 },
  // Claude: 프롬프트 10만 토큰 이하 구간
  'claude-haiku-5-5': { input: 0.1, inputWorst: 0.1, output: 0.5, imageTokensWorst: 12 },
  'claude-sonnet-5-6': { input: 2, inputWorst: 2, output: 10, imageTokensWorst: 12 },
  // Gemini: 출력 단가에 추론(thinking) 토큰 포함
  'gemini-3.5-flash-lite': { input: 0.3, inputWorst: 0.3, output: 2.5, imageTokensWorst: 1120 },
  'gemini-3.1-flash-lite': { input: 0.25, inputWorst: 0.25, output: 1.5, imageTokensWorst: 1120 },
  'gemini-helium': { input: 1.5, inputWorst: 1.5, output: 7.5, imageTokensWorst: 1120 },
};

/** 앱이 강제하는 요청당 최대값 */
export const MAX_INPUT_TOKENS = 8000;
export const MAX_OUTPUT_TOKENS = 1024;
const INPUT_MARGIN_TOKENS = 1000;

export function priceFor(model: string): ModelPrice | undefined {
  return Object.hasOwn(PRICE_TABLE, model) ? PRICE_TABLE[model] : undefined;
}

export function priceTableFresh(now: Date = new Date()): boolean {
  const age = now.getTime() - Date.parse(`${PRICE_CHECKED_AT}T00:00:00Z`);
  return age >= 0 && age <= PRICE_MAX_AGE_DAYS * 86_400_000;
}

const IMAGE_DATA_RE = /"(?:image_url|data)"\s*:\s*"(?:data:image\/[a-z]+;base64,)?[A-Za-z0-9+/=]{200,}"/g;

/**
 * 입력 토큰 상한 추정: 이미지 데이터를 뺀 요청 본문의 UTF-8 바이트 수(토큰 수보다 항상 크거나 같음)
 * + 이미지 수 × 이미지 최악 토큰 + 여유 1,000.
 */
export function estimateInputTokens(body: string, price: ModelPrice): number {
  const images = body.match(IMAGE_DATA_RE)?.length ?? 0;
  const stripped = body.replace(IMAGE_DATA_RE, '""');
  return Buffer.byteLength(stripped, 'utf8') + images * price.imageTokensWorst + INPUT_MARGIN_TOKENS;
}

export function costMicroUsd(price: ModelPrice, inputTokens: number, outputTokens: number, worst: boolean): number {
  const inRate = worst ? price.inputWorst : price.input;
  return Math.ceil(inputTokens * inRate + outputTokens * price.output);
}
