/** M2-3 앱·브라우저 연결 IPC. 렌더러는 고정 채널만 호출한다. */

export const M2_BROWSER_IPC = {
  institutions: 'm2:browser-institutions',
  launch: 'm2:browser-launch',
  status: 'm2:browser-status',
  beginLogin: 'm2:browser-begin-login',
  confirmLogin: 'm2:browser-confirm-login',
  mockLogin: 'm2:browser-mock-login',
  search: 'm2:browser-search',
  myRoom: 'm2:browser-my-room',
  pause: 'm2:browser-pause',
  resume: 'm2:browser-resume',
  stop: 'm2:browser-stop',
  takeOver: 'm2:browser-take-over',
  release: 'm2:browser-release',
  lookups: 'm2:browser-lookups',
} as const;

export interface BrowserInstitutionChoice {
  institutionId: string;
  name: string;
  accountLinked: boolean;
  liveAccessEnabled: false;
}

export interface BrowserAppStatus {
  institutionId: string | null;
  institutionName: string | null;
  loginState: 'logged_out' | 'logged_in' | 'expired' | 'auth_required' | 'none';
  identityConfirmed: boolean;
  control: 'closed' | 'agent' | 'user' | 'paused' | 'stopped' | 'none';
  checkedAt: string | null;
  source: 'mock' | null;
  failureReason: string | null;
}

export interface BrowserLookupView {
  id: string;
  institutionId: string;
  kind: 'login' | 'search' | 'my_room';
  status: 'success' | 'failed';
  source: 'mock';
  checkedAt: string;
  failureReason: string | null;
  query: string | null;
  courses: Array<{
    externalCourseId: string;
    title: string;
    educationYear: number;
    hours: number;
    linkedCourseId: string | null;
    linkedCourseTitle: string | null;
  }>;
  myRoom: Array<{
    externalCourseId: string;
    title: string;
    progressPercent: number | null;
    completed: boolean;
    educationYear: number | null;
    linkedCourseId: string | null;
    linkedCourseTitle: string | null;
  }>;
}
