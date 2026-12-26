import { describe, expect, it } from 'vitest';
import { buildResponsesRequest, FORBIDDEN_BODY_FIELDS, RequestBuildError } from '../../src/main/providers/openai-chatgpt/responsesRequest';
import { TRAINING_PROGRESS_TOOL } from '../../src/main/tools/trainingProgress';

const base = { model: 'm', input: [{ role: 'user' as const, content: 'hi' }] };

describe('Responses 요청 빌더', () => {
  it('store:false, stream:true 가 항상 고정된다', () => {
    const b = buildResponsesRequest(base);
    expect(b.store).toBe(false);
    expect(b.stream).toBe(true);
  });

  it.each(FORBIDDEN_BODY_FIELDS)('지원되지 않는 필드 %s 는 거부한다', (f) => {
    expect(() => buildResponsesRequest({ ...base, extra: { [f]: 1 } })).toThrow(RequestBuildError);
  });

  it('store/stream 덮어쓰기를 거부한다', () => {
    expect(() => buildResponsesRequest({ ...base, extra: { store: true } })).toThrow(RequestBuildError);
    expect(() => buildResponsesRequest({ ...base, extra: { stream: false } })).toThrow(RequestBuildError);
  });

  it("role:'system' 입력을 거부한다", () => {
    expect(() => buildResponsesRequest({ model: 'm', input: [{ role: 'system', content: 'x' } as never] })).toThrow(RequestBuildError);
  });

  it('model 이 비면 거부한다', () => {
    expect(() => buildResponsesRequest({ ...base, model: '' })).toThrow(RequestBuildError);
  });

  it('도구는 namespace 로 묶거나 additional_tools 입력 아이템으로 전달한다(스키마는 가정)', () => {
    const ns = buildResponsesRequest({ ...base, tools: [TRAINING_PROGRESS_TOOL] });
    expect((ns.tools as Array<{ type: string }>)[0]?.type).toBe('namespace');
    const ad = buildResponsesRequest({ ...base, tools: [TRAINING_PROGRESS_TOOL], toolVariant: 'additional_tools' });
    expect((ad.input as Array<{ type?: string }>)[0]?.type).toBe('additional_tools');
    expect(ad.tools).toBeUndefined();
  });

  it('호스팅 도구(web_search 등)를 만들지 않는다', () => {
    const s = JSON.stringify(buildResponsesRequest({ ...base, tools: [TRAINING_PROGRESS_TOOL] }));
    expect(s).not.toMatch(/web_search|file_search|code_interpreter|computer_use|image_generation/);
  });
});
