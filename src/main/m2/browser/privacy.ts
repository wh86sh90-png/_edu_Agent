import { redactString } from '../../security/redactor';
import type { CourseSearchHit, InstitutionBrowserProfile, ModelScreenPayload, MyRoomRow, ScreenKind, LoginState } from './types';

const PHONE_RE = /\b01[016789]-?\d{3,4}-?\d{4}\b/g;
const EMPLOYEE_RE = /\bMOCK-\d{4}\b/g;
const NEIS_RE = /\bN\d{10}\b/g;
const PASSWORD_RE = /mock-portal-pass-[A-Za-z0-9]+/g;
const TOKEN_RE = /\btok_[A-Za-z0-9_-]+\b/g;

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

/** 로그인 화면과 비밀번호, 불필요한 개인정보를 모델 입력에서 제거한다. */
export function sanitizeForModel(input: {
  profile: InstitutionBrowserProfile;
  payload: ModelScreenPayload;
}): ModelScreenPayload | null {
  if (input.payload.screen === 'login' || input.payload.screen === 'expired') return null;
  const payload = businessModelPayload(input.payload);
  const json = JSON.stringify(payload);
  const cleaned = redactPersonal(json, input.profile);
  return JSON.parse(cleaned) as ModelScreenPayload;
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
