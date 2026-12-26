import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runTrainingProgressToolLoop } from '../../src/main/lab/toolLoop';
import type { StreamEvent } from '../../src/main/providers/types';
import { collect, makeHarness, type Harness } from '../helpers/harness';
import { MockOpenAI } from '../helpers/mockOpenAI';

const mock = new MockOpenAI();
beforeAll(() => mock.start());
afterAll(() => mock.stop());

let h: Harness;
beforeEach(async () => {
  mock.scenario = 'text';
  mock.responsesBodies.length = 0;
  mock.tokenRequests.length = 0;
  h = await makeHarness(mock);
  await h.provider.signIn();
  return () => h.cleanup();
});

const req = { model: 'mock-model-a', input: [{ role: 'user' as const, content: '가상 질문' }] };

describe('[MOCK] 모델 목록 / 추론 / 스트리밍', () => {
  it('visibility=list 모델만 반환한다', async () => {
    expect(await h.provider.listModels()).toEqual([{ slug: 'mock-model-a', displayName: 'Mock Model A' }]);
  });

  it('텍스트 추론: 요청은 store:false, stream:true 이며 완료는 response.completed 로만 인정', async () => {
    const ev = await collect(h.provider.stream(req));
    expect(ev.at(-1)).toMatchObject({ type: 'completed', text: 'OK-M0' });
    expect(mock.responsesBodies[0]).toMatchObject({ store: false, stream: true, model: 'mock-model-a' });
  });

  it('스트리밍: 완료 이전에 여러 delta 가 순서대로 도착한다', async () => {
    mock.scenario = 'long';
    const ev = await collect(h.provider.stream(req));
    const deltas = ev.filter((e) => e.type === 'delta');
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    expect(ev.findIndex((e) => e.type === 'completed')).toBe(ev.length - 1);
    expect((ev.at(-1) as Extract<StreamEvent, { type: 'completed' }>).text).toContain('chunk0 chunk1');
  });

  it('response.completed 없이 끝난 스트림은 성공이 아니라 incomplete', async () => {
    mock.scenario = 'no_completed';
    const ev = await collect(h.provider.stream(req));
    expect(ev.some((e) => e.type === 'completed')).toBe(false);
    expect(ev.at(-1)).toEqual({ type: 'incomplete', reason: 'stream_ended_without_completed' });
  });

  it('response.incomplete 이벤트를 성공으로 처리하지 않는다', async () => {
    mock.scenario = 'incomplete';
    const ev = await collect(h.provider.stream(req));
    expect(ev.at(-1)).toEqual({ type: 'incomplete', reason: 'max_output_tokens' });
  });

  it('이미지 입력(가상 1x1 PNG data URL)이 input_image 로 전달된다', async () => {
    mock.scenario = 'image_echo';
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const ev = await collect(
      h.provider.stream({
        model: 'mock-model-a',
        input: [{ role: 'user', content: [{ type: 'input_text', text: '이 이미지를 설명' }, { type: 'input_image', image_url: png }] }],
      }),
    );
    expect(ev.at(-1)).toMatchObject({ type: 'completed', text: 'IMAGE-RECEIVED 빨강' });
  });

  it.each(['namespace', 'additional_tools'] as const)('도구 호출 루프(%s): 가상 진도율 72% 를 모델 응답에 반영', async (variant) => {
    mock.scenario = 'tool_call';
    h.provider.setToolVariant(variant);
    const r = await runTrainingProgressToolLoop(h.provider, { model: 'mock-model-a', prompt: 'EMP-0001 의 SAFETY-101 진도율은?' });
    expect(r.toolCalls).toHaveLength(1);
    expect(r.toolCalls[0]!.name).toBe('get_training_progress');
    expect(r.finalText).toContain('72%');
    expect(r.turns).toBe(2);
    const second = JSON.stringify(mock.responsesBodies[1]!.input);
    expect(second).toContain('function_call_output');
  });
});

describe('[MOCK] 한도/오류 처리 (폴백 없음, 반복 재시도 없음)', () => {
  const cases: Array<[number, string, string]> = [
    [429, 'subscription_sharing_usage_limit_exceeded', 'OPEN_USAGE_SETTINGS'],
    [403, 'subscription_sharing_user_not_eligible', 'EXPLAIN_NOT_ELIGIBLE'],
    [400, 'subscription_sharing_unsupported_capability', 'REMOVE_CAPABILITY'],
    [503, 'subscription_sharing_usage_unavailable', 'BACKOFF'],
  ];
  it.each(cases)('HTTP %i %s → %s', async (status, code, recovery) => {
    mock.scenario = { status, body: { error: { code, param: 'tools', message: 'x' } } };
    const err = await collect(h.provider.stream(req)).catch((e: unknown) => e);
    const n = h.provider.normalizeError(err);
    expect(n.code).toBe(code);
    expect(n.recovery).toBe(recovery);
    expect(n.fallbackAllowed).toBe(false);
    expect(n.requestId).toBe('req_mock_1');
    expect(mock.responsesBodies).toHaveLength(1);
    expect(mock.tokenRequests.filter((t) => t.grant_type === 'refresh_token')).toHaveLength(0);
  });

  it('스트림 중 response.failed(한도 초과)는 failed 이벤트로 전달된다', async () => {
    mock.scenario = 'stream_failed_usage_limit';
    const ev = await collect(h.provider.stream(req));
    expect(ev.at(-1)).toMatchObject({ type: 'failed', code: 'subscription_sharing_usage_limit_exceeded' });
    expect(ev.some((e) => e.type === 'completed')).toBe(false);
  });

  it('토큰이 계속 401 이면 한 번 갱신 후 포기한다(무한 재시도 없음)', async () => {
    mock.scenario = { status: 401, body: { detail: 'denied' } };
    const err = await collect(h.provider.stream(req)).catch((e: unknown) => e);
    expect(h.provider.normalizeError(err).recovery).toBe('RELOGIN');
    expect(mock.responsesBodies).toHaveLength(2);
    expect(mock.tokenRequests.filter((t) => t.grant_type === 'refresh_token')).toHaveLength(1);
  });

  it('사용량 조회 수단은 UNAVAILABLE 이며 수동 확인 URL 을 안내한다', async () => {
    const u = await h.provider.usageInfo();
    expect(u.availability).toBe('UNAVAILABLE');
    expect(u.manageUrl).toBe('https://chatgpt.com/settings/usage');
  });
});

describe('[MOCK] 로그/저장소 카나리', () => {
  it('전체 흐름 후 로그에 발급된 비밀값이 없다', async () => {
    mock.scenario = 'long';
    await collect(h.provider.stream(req));
    mock.expireAllAccessTokens();
    await h.provider.listModels();
    await h.provider.signOut();
    const logs = h.log.lines.join('\n');
    for (const s of mock.issuedSecrets) expect(logs).not.toContain(s);
    expect(logs).not.toContain('가상 질문');
  });
});
