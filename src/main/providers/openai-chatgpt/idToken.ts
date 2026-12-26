import { createLocalJWKSet, jwtVerify, decodeJwt, type JSONWebKeySet } from 'jose';
import type { FetchLike } from '../../net/http';

export class IdTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdTokenError';
  }
}

export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  email?: string;
  expiresAt: number;
}

/** JWKS 로 서명(RS256)을 검증하고 iss / aud(=발급 client_id) / exp / nonce 를 확인한다. */
export async function verifyIdToken(
  fetchFn: FetchLike,
  p: { idToken: string; jwksUri: string; issuer: string; audience: string; nonce: string },
): Promise<VerifiedIdentity> {
  const res = await fetchFn(p.jwksUri, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new IdTokenError(`JWKS 조회 실패 HTTP ${res.status}`);
  const jwks = (await res.json()) as JSONWebKeySet;
  try {
    const { payload } = await jwtVerify(p.idToken, createLocalJWKSet(jwks), {
      issuer: p.issuer,
      audience: p.audience,
      algorithms: ['RS256'],
    });
    if (payload.nonce !== p.nonce) throw new IdTokenError('nonce 불일치');
    if (typeof payload.sub !== 'string' || !payload.sub) throw new IdTokenError('sub 누락');
    const identity: VerifiedIdentity = {
      issuer: String(payload.iss),
      subject: payload.sub,
      expiresAt: Number(payload.exp),
    };
    if (typeof payload.email === 'string') identity.email = payload.email;
    return identity;
  } catch (e) {
    if (e instanceof IdTokenError) throw e;
    throw new IdTokenError(`ID 토큰 검증 실패: ${(e as Error).name}`);
  }
}

/** 서명 검증 없이 클레임만 읽는다(표시/만료 계산 전용, 신뢰 판단에 쓰지 않는다). */
export function peekExp(jwt: string): number | undefined {
  try {
    const exp = decodeJwt(jwt).exp;
    return typeof exp === 'number' ? exp : undefined;
  } catch {
    return undefined;
  }
}
