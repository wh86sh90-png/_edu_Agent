/** 도구 인자 검증용 최소 JSON Schema 검사기. 외부 의존 없이 필요한 범위(타입, 필수, 열거, 길이, 범위, 패턴, 추가 필드 금지)만 다룬다. */

export interface FieldSchema {
  type: 'string' | 'number' | 'integer' | 'boolean';
  description?: string;
  enum?: readonly (string | number)[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

export interface ObjectSchema {
  type: 'object';
  properties: Record<string, FieldSchema>;
  required: readonly string[];
  additionalProperties: false;
}

export type ValidationResult = { ok: true; value: Record<string, unknown> } | { ok: false; errors: string[] };

export function validateArgs(schema: ObjectSchema, raw: unknown): ValidationResult {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: ['인자는 객체여야 합니다'] };
  const input = raw as Record<string, unknown>;
  for (const k of Object.keys(input)) {
    if (!(k in schema.properties)) errors.push(`허용되지 않은 필드: ${k.slice(0, 40)}`);
  }
  for (const k of schema.required) {
    if (input[k] === undefined) errors.push(`필수 필드 누락: ${k}`);
  }
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(schema.properties)) {
    const v = input[k];
    if (v === undefined) continue;
    const bad = (why: string) => errors.push(`${k}: ${why}`);
    if (f.type === 'string') {
      if (typeof v !== 'string') bad('문자열이어야 합니다');
      else {
        if (f.minLength !== undefined && v.length < f.minLength) bad(`최소 ${f.minLength}자`);
        if (v.length > (f.maxLength ?? 500)) bad(`최대 ${f.maxLength ?? 500}자`);
        if (f.pattern && !new RegExp(f.pattern).test(v)) bad('형식이 올바르지 않습니다');
        // 제어문자는 허용하지 않는다(도구 인자에 숨은 지시·구분자 삽입 방지).
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) bad('제어문자를 포함할 수 없습니다');
      }
    } else if (f.type === 'number' || f.type === 'integer') {
      if (typeof v !== 'number' || !Number.isFinite(v)) bad('숫자여야 합니다');
      else {
        if (f.type === 'integer' && !Number.isInteger(v)) bad('정수여야 합니다');
        if (f.minimum !== undefined && v < f.minimum) bad(`최소 ${f.minimum}`);
        if (f.maximum !== undefined && v > f.maximum) bad(`최대 ${f.maximum}`);
      }
    } else if (f.type === 'boolean' && typeof v !== 'boolean') bad('불리언이어야 합니다');
    if (f.enum && !f.enum.includes(v as string | number)) bad('허용된 값이 아닙니다');
    out[k] = v;
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: out };
}
