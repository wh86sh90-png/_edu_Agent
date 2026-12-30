/** 실제 연수기관 호스트. M2-2에서는 허용 목록에 넣지 않고 이동을 차단한다. */
export const BLOCKED_LIVE_HOSTS = ['edu.cbe.go.kr', 'www.edu.cbe.go.kr', 'learning.neti.go.kr'] as const;

export function isBlockedLiveHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return BLOCKED_LIVE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

export function assertMockOrigin(origin: string): URL {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error('모의 기관 주소가 올바르지 않습니다');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error('M2-2는 루프백 모의 기관만 허용합니다');
  }
  if (isBlockedLiveHost(url.hostname)) throw new Error('실제 기관 호스트는 허용하지 않습니다');
  return url;
}
