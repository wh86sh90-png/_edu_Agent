import { describe, expect, it } from 'vitest';
import { validateOpenAiResponsesCallLinkage } from '../helpers/m2MockOpenAi';

describe('M2 모의 OpenAI call_id 연결', () => {
  it('function_call_output 만 있으면 실패한다', () => {
    const raw = JSON.stringify({
      model: 'gpt-6-luna',
      input: [{ type: 'function_call_output', call_id: 'call_1', output: '{}' }],
    });
    const result = validateOpenAiResponsesCallLinkage(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/call_1/);
  });

  it('call_id 가 일치하면 통과한다', () => {
    const raw = JSON.stringify({
      model: 'gpt-6-luna',
      input: [
        { type: 'function_call', call_id: 'call_1', name: 'read_own_status', arguments: '{}' },
        { type: 'function_call_output', call_id: 'call_1', output: '{}' },
      ],
    });
    expect(validateOpenAiResponsesCallLinkage(raw).ok).toBe(true);
  });

  it('call_id 가 다르면 실패한다', () => {
    const raw = JSON.stringify({
      model: 'gpt-6-luna',
      input: [
        { role: 'assistant', content: '도구를 호출했습니다' },
        { type: 'function_call_output', call_id: 'call_2', output: '{}' },
      ],
    });
    expect(validateOpenAiResponsesCallLinkage(raw).ok).toBe(false);
  });
});