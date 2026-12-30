/** 기관별 브라우저 설정. 공통 에이전트는 이 값만 보고 화면을 해석한다. */

export type LoginState = 'logged_out' | 'logged_in' | 'expired' | 'auth_required';

export type ScreenKind = 'login' | 'search' | 'my_room' | 'course' | 'expired' | 'other';

export type SessionControl = 'closed' | 'agent' | 'user' | 'paused' | 'stopped';

export interface InstitutionBrowserProfile {
  institutionId: string;
  displayName: string;
  /** 문서상 실제 시작 주소. 이번 단계에서는 열지 않는다. */
  documentedStartUrl: string | null;
  liveAccessEnabled: false;
  allowedOrigin: string;
  allowedPathPatterns: RegExp[];
  sensitivePathPatterns: RegExp[];
  loginPath: string;
  searchPath: string;
  myRoomPath: string;
  searchQueryParam: string;
  loginUserSelector: string;
  loginPasswordSelector: string;
  loginSubmitSelector: string;
  searchInputSelector: string;
  searchSubmitSelector: string;
  expiredNotice: RegExp;
  personalLabels: string[];
  /** 로그인 완료를 화면 근거로 확인할 때 읽는 계정 표시. 경로 변경만으로 성공 처리하지 않는다. */
  institutionAccountSelector: string;
  loggedInMarkerSelector: string;
}

export interface CourseSearchHit {
  externalCourseId: string;
  title: string;
  educationYear: number;
  hours: number;
}

export interface MyRoomRow {
  externalCourseId: string;
  title: string;
  progressPercent: number | null;
  completed: boolean;
  /** 화면에 교육연도가 없으면 null. 연결 시 연도 미확인으로 본다. */
  educationYear?: number | null;
}

/** 모델에 보내는 최소 업무 필드. 원본 DOM 전체와 개인정보는 넣지 않는다. */
export interface ModelScreenPayload {
  institutionId: string;
  screen: ScreenKind;
  loginState: LoginState;
  courses?: Array<{ title: string; externalCourseId: string; educationYear: number; hours: number }>;
  myRoom?: Array<{ title: string; externalCourseId: string; progressPercent: number | null; completed: boolean }>;
}

export interface LookupResult<T> {
  ok: true;
  data: T;
}

export class BrowserLookupError extends Error {
  constructor(
    readonly code: 'login_required' | 'expired' | 'identity_mismatch' | 'recognition_failed' | 'control_changed' | 'blocked',
    message: string,
  ) {
    super(message);
    this.name = 'BrowserLookupError';
  }
}

export interface SessionView {
  institutionId: string;
  userId: string;
  institutionAccountId: string;
  identityConfirmed: boolean;
  loginState: LoginState;
  control: SessionControl;
  url: string;
}
