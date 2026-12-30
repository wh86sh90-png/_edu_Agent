import { redactString } from '../../security/redactor';
import type { CourseSearchHit, InstitutionBrowserProfile, LoginState, ModelScreenPayload, MyRoomRow, ScreenKind } from './types';

const PHONE_RE = /\b01[016789]-?\d{3,4}-?\d{4}\b/g;
const EMPLOYEE_RE = /\bMOCK-\d{4}\b/g;
const NEIS_RE = /\bN\d{10}\b/g;
const TOKEN_RE = /\btok_[A-Za-z0-9_-]+\b/g;
const PASSWORD_RE = /mock-portal-pass-[A-Za-z0-9]+/g;
const COURSE_ID_RE = /^[A-Z]-\d{3}$/;
const INSTITUTION_ID_RE = /^mock-[a-z0-9-]+$/;
const SCREENS = new Set<ScreenKind>(['login', 'search', 'my_room', 'course', 'expired', 'other']);
const LOGIN_STATES = new Set<LoginState>(['logged_out', 'logged_in', 'expired', 'auth_required']);

export function businessModelPayload(input: {
  institutionId: string;
  screen: ScreenKind;
  loginState: LoginState;
  courses?: CourseSearchHit[];
  myRoom?: MyRoomRow[];
}): ModelScreenPayload {
  return {
    institutionId: input.institutionId,
    screen: input.screen,
    loginState: input.loginState,
    ...(input.courses ? { courses: input.courses.map((c) => ({ title: c.title, externalCourseId: c.externalCourseId, educationYear: c.educationYear, hours: c.hours })) } : {}),
    ...(input.myRoom ? { myRoom: input.myRoom.map((r) => ({ title: r.title, externalCourseId: r.externalCourseId, progressPercent: r.progressPercent, completed: r.completed })) } : {}),
  };
}

/** 로그인 화면과 비밀번호, 불필요한 개인정보를 모델 입력에서 제거한다. JSON 전체를 다시 쓰지 않는다. */
export function sanitizeForModel(input: {
  profile: InstitutionBrowserProfile;
  payload: ModelScreenPayload;
}): ModelScreenPayload | null {
  if (input.payload.screen === 'login' || input.payload.screen === 'expired') return null;
  const payload = businessModelPayload(input.payload);
  if (!INSTITUTION_ID_RE.test(payload.institutionId) || !SCREENS.has(payload.screen) || !LOGIN_STATES.has(payload.loginState)) return null;
  const courses = payload.courses?.map((course) => maskCourse(course, input.profile));
  const myRoom = payload.myRoom?.map((row) => maskMyRoom(row, input.profile));
  if (courses?.some((course) => course === null) || myRoom?.some((row) => row === null)) return null;
  return {
    institutionId: payload.institutionId,
    screen: payload.screen,
    loginState: payload.loginState,
    ...(courses ? { courses: courses as NonNullable<typeof courses[number]>[] } : {}),
    ...(myRoom ? { myRoom: myRoom as NonNullable<typeof myRoom[number]>[] } : {}),
  };
}

export function redactPersonal(text: string, profile: InstitutionBrowserProfile): string {
  let out = redactString(text);
  out = out
    .replace(PHONE_RE, '[연락처 숨김]')
    .replace(EMPLOYEE_RE, '[교직원번호 숨김]')
    .replace(NEIS_RE, '[나이스번호 숨김]')
    .replace(TOKEN_RE, '[인증토큰 숨김]')
    .replace(PASSWORD_RE, '[비밀번호 숨김]');
  out = out.replace(/가상학습자[A-Z0-9]+/g, '[이름 숨김]');
  for (const label of profile.personalLabels) {
    const re = new RegExp(`${label}\\s*[:：]?\\s*\\S+`, 'g');
    out = out.replace(re, `${label} [숨김]`);
  }
  return out;
}

function maskCourse(
  course: { title: string; externalCourseId: string; educationYear: number; hours: number },
  profile: InstitutionBrowserProfile,
): { title: string; externalCourseId: string; educationYear: number; hours: number } | null {
  if (typeof course.title !== 'string' || typeof course.externalCourseId !== 'string') return null;
  if (!COURSE_ID_RE.test(course.externalCourseId)) return null;
  if (!Number.isFinite(course.educationYear) || !Number.isFinite(course.hours)) return null;
  return {
    title: redactPersonal(course.title, profile),
    externalCourseId: course.externalCourseId,
    educationYear: course.educationYear,
    hours: course.hours,
  };
}

function maskMyRoom(
  row: { title: string; externalCourseId: string; progressPercent: number | null; completed: boolean },
  profile: InstitutionBrowserProfile,
): { title: string; externalCourseId: string; progressPercent: number | null; completed: boolean } | null {
  if (typeof row.title !== 'string' || typeof row.externalCourseId !== 'string' || typeof row.completed !== 'boolean') return null;
  if (!COURSE_ID_RE.test(row.externalCourseId)) return null;
  if (row.progressPercent !== null && !Number.isFinite(row.progressPercent)) return null;
  return {
    title: redactPersonal(row.title, profile),
    externalCourseId: row.externalCourseId,
    progressPercent: row.progressPercent,
    completed: row.completed,
  };
}
