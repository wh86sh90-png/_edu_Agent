/** 브라우저 엔진이 에이전트 계층에 노출하는 계약. 모델은 이 계약을 직접 호출하지 않고 Tool Registry 를 통해서만 쓴다. */

export interface SnapshotElement {
  /** 스냅샷 세대 안에서만 유효한 요소 참조 ID(예: e12) */
  ref: string;
  role: string;
  name: string;
  /** 입력 요소의 현재 값. 비밀번호 입력란은 항상 빈 문자열 */
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  href?: string;
}

export interface PageSnapshot {
  generation: number;
  url: string;
  title: string;
  /** 화면에 보이는 텍스트 요약(길이 상한 적용, 비밀번호 값 제외) */
  text: string;
  elements: SnapshotElement[];
  truncated: boolean;
}

export type EngineState = 'closed' | 'agent' | 'user';

export class BrowserEngineError extends Error {
  constructor(
    readonly code:
      | 'not_running'
      | 'user_control'
      | 'blocked_navigation'
      | 'stale_ref'
      | 'unknown_ref'
      | 'timeout'
      | 'aborted'
      | 'sensitive_screen'
      | 'download_failed'
      | 'invalid_argument'
      | 'browser_error',
    message: string,
  ) {
    super(message);
    this.name = 'BrowserEngineError';
  }
}

export interface DownloadRecord {
  fileName: string;
  path: string;
  bytes: number;
  /** 파일 앞부분이 %PDF- 로 시작하는지 */
  isPdf: boolean;
  /** 다운로드를 시작한 이수증 경로의 과정 ID. 이수증이 아니면 null */
  courseId: string | null;
}
