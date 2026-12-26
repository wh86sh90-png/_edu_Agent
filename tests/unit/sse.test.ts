import { describe, expect, it } from 'vitest';
import { parseSse } from '../../src/main/providers/openai-chatgpt/sse';

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}
async function all(s: ReadableStream<Uint8Array>) {
  const out = [];
  for await (const m of parseSse(s)) out.push(m);
  return out;
}

describe('SSE 파서', () => {
  it('LF/CRLF, event/data 필드를 해석한다', async () => {
    const r = await all(streamOf(['event: a\ndata: {"x":1}\n\n', 'event: b\r\ndata: {"y":2}\r\n\r\n']));
    expect(r).toEqual([
      { event: 'a', data: '{"x":1}' },
      { event: 'b', data: '{"y":2}' },
    ]);
  });

  it('청크 경계가 메시지 중간을 가로질러도 복원한다', async () => {
    const r = await all(streamOf(['event: a\nda', 'ta: {"x":', '1}\n', '\nevent: b\ndata: 2\n\n']));
    expect(r.map((m) => m.data)).toEqual(['{"x":1}', '2']);
  });

  it('주석과 다중 data 라인을 처리한다', async () => {
    const r = await all(streamOf([': keepalive\n\ndata: l1\ndata: l2\n\n']));
    expect(r).toEqual([{ data: 'l1\nl2' }]);
  });

  it('마지막 빈 줄 없이 끝나도 꼬리 메시지를 전달한다', async () => {
    const r = await all(streamOf(['data: tail']));
    expect(r).toEqual([{ data: 'tail' }]);
  });
});
