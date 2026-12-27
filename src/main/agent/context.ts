import { buildOpenAiApiRequest } from '../api/openaiApiClient';
import { MAX_INPUT_TOKENS } from '../api/pricing';
import type { ApiToolDefinition, ApiTurn } from '../api/types';

const KEEP_TEXT = 800;
const MIN_TEXT = 160;
const INPUT_MARGIN_TOKENS = 1000;

interface ScreenBits {
  url: string;
  title: string;
  text: string;
  elements: string;
}

/** 요청 본문 UTF-8 바이트 + 여유 1,000. 전송 전 입력 상한 추정과 같은 방식이다. */
export function estimateAgentInputTokens(turns: ApiTurn[], tools: ApiToolDefinition[]): number {
  const body = JSON.stringify(buildOpenAiApiRequest({ model: 'gpt-6-luna', turns, tools, maxOutputTokens: 800 }));
  return Buffer.byteLength(body, 'utf8') + INPUT_MARGIN_TOKENS;
}

function screenOf(output: string): ScreenBits | null {
  try {
    const v = JSON.parse(output) as Record<string, unknown>;
    if (typeof v.untrusted_page_text !== 'string' && typeof v.elements !== 'string') return null;
    return {
      url: typeof v.url === 'string' ? v.url : '',
      title: typeof v.title === 'string' ? v.title : '',
      text: typeof v.untrusted_page_text === 'string' ? v.untrusted_page_text : '',
      elements: typeof v.elements === 'string' ? v.elements : '',
    };
  } catch {
    return null;
  }
}

function compressToolOutput(output: string, keepScreen: boolean, textLimit: number): string {
  const screen = screenOf(output);
  if (!screen) {
    if (Buffer.byteLength(output, 'utf8') <= 400) return output;
    return JSON.stringify({ omitted: true, note: '이전 도구 결과를 줄였습니다', excerpt: output.slice(0, 160) });
  }
  if (!keepScreen) {
    return JSON.stringify({ url: screen.url, title: screen.title, omitted: true, note: '이전 화면 정보는 제거했습니다. 현재 화면은 다시 확인하세요.' });
  }
  const text = screen.text.slice(0, textLimit);
  return JSON.stringify({
    url: screen.url,
    title: screen.title,
    untrusted_page_text: text,
    elements: screen.elements,
    truncated: screen.text.length > textLimit,
  });
}

function compressTurns(turns: ApiTurn[], textLimit: number): ApiTurn[] {
  let lastScreen = -1;
  turns.forEach((t, i) => {
    if (t.role === 'tool' && screenOf(t.output)) lastScreen = i;
  });
  return turns.map((t, i) => {
    if (t.role !== 'tool') return t;
    return { ...t, output: compressToolOutput(t.output, i === lastScreen, textLimit) };
  });
}

function summarizeOlder(turns: ApiTurn[]): ApiTurn[] {
  let lastAssistant = -1;
  for (let i = 0; i < turns.length; i += 1) if (turns[i]?.role === 'assistant') lastAssistant = i;
  const head = turns[0];
  const tail = lastAssistant >= 0 ? turns.slice(lastAssistant) : turns.slice(1);
  const lines: string[] = [];
  const middleEnd = lastAssistant >= 0 ? lastAssistant : turns.length;
  for (const t of turns.slice(1, middleEnd)) {
    if (t.role === 'assistant' && t.toolCalls.length) lines.push(`호출 ${t.toolCalls.map((c) => c.name).join(', ')}`);
    if (t.role === 'tool') lines.push(`${t.name}: ${t.output.slice(0, 100)}`);
  }
  const out: ApiTurn[] = [];
  if (head) out.push(head);
  out.push({ role: 'user', text: `이전 진행 요약(화면 원문 없음):\n${lines.slice(-16).join('\n') || '없음'}` });
  out.push(...tail);
  return out;
}

/**
 * 모델에 보내기 전에 과거 화면과 긴 도구 결과를 줄인다.
 * 입력 토큰 상한 값 자체는 바꾸지 않는다. 최신 화면의 요소 참조는 남긴다.
 */
export function compactTurnsForModel(turns: ApiTurn[], tools: ApiToolDefinition[]): { turns: ApiTurn[]; compacted: boolean; estimate: number } {
  const compressed = compressTurns(turns, KEEP_TEXT);
  let compacted = compressed.some((t, i) => {
    const prev = turns[i];
    return t.role === 'tool' && prev?.role === 'tool' && t.output !== prev.output;
  });
  let estimate = estimateAgentInputTokens(compressed, tools);
  if (estimate <= MAX_INPUT_TOKENS) return { turns: compressed, compacted, estimate };

  const summarized = compressTurns(summarizeOlder(compressed), KEEP_TEXT);
  compacted = true;
  estimate = estimateAgentInputTokens(summarized, tools);
  if (estimate <= MAX_INPUT_TOKENS) return { turns: summarized, compacted, estimate };

  const shrunk = compressTurns(summarized, MIN_TEXT);
  estimate = estimateAgentInputTokens(shrunk, tools);
  return { turns: shrunk, compacted: true, estimate };
}
