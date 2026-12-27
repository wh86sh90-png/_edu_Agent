import { describe, expect, it } from 'vitest';
import { compactTurnsForModel, estimateAgentInputTokens } from '../../src/main/agent/context';
import { buildTools } from '../../src/main/agent/tools';
import { MAX_INPUT_TOKENS } from '../../src/main/api/pricing';
import type { ApiTurn } from '../../src/main/api/types';

const tools = buildTools().map((t) => ({ name: t.name, description: t.description, parameters: t.parameters as unknown as Record<string, unknown> }));

function snapshotTurn(n: number, text: string): ApiTurn[] {
  return [
    { role: 'assistant', text: '', toolCalls: [{ callId: `c${n}`, name: 'snapshot', arguments: '{}' }], providerState: [{ type: 'function_call', call_id: `c${n}`, name: 'snapshot', arguments: '{}' }] },
    { role: 'tool', callId: `c${n}`, name: 'snapshot', output: JSON.stringify({ url: 'http://127.0.0.1/courses', title: '과정', generation: n, untrusted_page_text: text, elements: `[e${n}] link "개인정보 보호 교육"`, truncated: false }) },
  ];
}

describe('에이전트 컨텍스트 관리', () => {
  it('입력 토큰 상한은 8000을 유지한다', () => {
    expect(MAX_INPUT_TOKENS).toBe(8000);
  });

  it('과거 화면을 쌓으면 상한을 넘고, 압축 후에는 상한 안이며 최신 참조는 남는다', () => {
    const turns: ApiTurn[] = [{ role: 'user', text: '개인정보 보호 교육을 신청하고 나의 강의실에서 확인해 줘' }];
    const page = '과정 목록 '.repeat(80);
    for (let i = 1; i <= 8; i += 1) turns.push(...snapshotTurn(i, `${page} 화면 ${i}`));
    const before = estimateAgentInputTokens(turns, tools);
    expect(before).toBeGreaterThan(MAX_INPUT_TOKENS);
    const packed = compactTurnsForModel(turns, tools);
    expect(packed.estimate).toBeLessThanOrEqual(MAX_INPUT_TOKENS);
    const last = [...packed.turns].reverse().find((t) => t.role === 'tool');
    expect(last && last.role === 'tool' ? last.output : '').toContain('[e8]');
    const old = packed.turns.find((t) => t.role === 'tool' && t.callId === 'c1');
    if (old && old.role === 'tool') expect(old.output).toContain('이전 화면 정보는 제거했습니다');
    else expect(packed.turns.some((t) => t.role === 'user' && t.text.includes('이전 진행 요약'))).toBe(true);
  });
});
