export const REDACTED = '[REDACTED]';

const SENSITIVE_KEYS = new Set(
  [
    'access_token',
    'refresh_token',
    'id_token',
    'id_token_hint',
    'login_hint',
    'code',
    'code_verifier',
    'code_challenge',
    'state',
    'nonce',
    'authorization',
    'cookie',
    'set-cookie',
    'client_secret',
    'password',
    'token',
    'email',
    'accesstoken',
    'refreshtoken',
    'idtoken',
  ].map((k) => k.toLowerCase()),
);

const JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const QUERY_PARAM_RE =
  /([?&](?:access_token|refresh_token|id_token|id_token_hint|login_hint|code|code_verifier|code_challenge|state|nonce|client_secret|token)=)[^&#\s"']+/gi;
const KV_RE =
  /\b(access_token|refresh_token|id_token|id_token_hint|code_verifier|client_secret)(["']?\s*[:=]\s*["']?)[^"'\s,&}]+/gi;

export function redactString(input: string): string {
  return input
    .replace(JWT_RE, REDACTED)
    .replace(BEARER_RE, (_m, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(QUERY_PARAM_RE, `$1${REDACTED}`)
    .replace(KV_RE, `$1$2${REDACTED}`)
    .replace(EMAIL_RE, REDACTED);
}

export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return REDACTED;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message), stack: value.stack ? redactString(value.stack) : undefined };
  }
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? REDACTED : redactValue(v, depth + 1);
  }
  return out;
}
