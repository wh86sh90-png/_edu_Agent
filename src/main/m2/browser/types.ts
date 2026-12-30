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
}

export interface ModelScreenPayload {
  institutionId: string;
  screen: ScreenKind;
  url: string;
  title: string;
  text: string;
  elements: Array<{ ref: string; role: string; name: string }>;
  loginState: LoginState;
}

export interface SessionView {
  institutionId: string;
  userId: string;
  loginState: LoginState;
  control: SessionControl;
  url: string;
}
