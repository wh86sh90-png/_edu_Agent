import { redactString } from '../../security/redactor';
import type { InstitutionBrowserProfile, ModelScreenPayload } from './types';

const PHONE_RE = /\b01[016789]-?\d{3,4}-?\d{4}\b/g;
const EMPLOYEE_RE = /\bMOCK-\d{4}\b/g;

/** 로그인 화면과 비밀번호, 불필요한 개인정보를 모델 입력에서 제거한다. */
export function sanitizeForModel(input: {
  profile: InstitutionBrowserProfile;
  payload: ModelScreenPayload;
  secrets?: string[];
}): ModelScreenPayload | null {
  if (input.payload.screen === 'login' || input.payload.screen === 'expired') return null;
  let text = input.payload.text;
  let title = input.payload.title;
  for (const secret of input.secrets ?? []) {
    if (secret) {
      text = text.split(secret).join('[숨김]');
      title = title.split(secret).join('[숨김]');
    }
  }
  text = redactPersonal(text, input.profile);
  title = redactPersonal(title, input.profile);
  const elements = input.payload.elements.map((el) => ({
    ...el,
    name: redactPersonal(el.name, input.profile),
  }));
  return { ...input.payload, title, text, elements };
}

export function redactPersonal(text: string, profile: InstitutionBrowserProfile): string {
  let out = redactString(text);
  out = out.replace(PHONE_RE, '[연락처 숨김]').replace(EMPLOYEE_RE, '[교직원번호 숨김]');
  out = out.replace(/가상학습자[A-Z0-9]+/g, '[이름 숨김]');
  for (const label of profile.personalLabels) {
    const re = new RegExp(`${label}\\s*[:：]?\\s*\\S+`, 'g');
    out = out.replace(re, `${label} [숨김]`);
  }
  return out;
}
