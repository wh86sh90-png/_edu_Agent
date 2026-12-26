import type { SecureStore } from '../security/secureStore';
import { registerSecret, unregisterSecret } from '../security/redactor';

export type ApiVendorId = 'openai' | 'anthropic' | 'gemini';

export interface ApiKeyStatus {
  saved: boolean;
  savedAt?: string;
}

interface StoredKey {
  key: string;
  savedAt: string;
}

export class ApiKeyFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiKeyFormatError';
  }
}

/** 키 형식 최소 검사. 공급사별 접두사는 바뀔 수 있어 강제하지 않는다. 오류 메시지에 입력값을 넣지 않는다. */
export function validateApiKey(raw: unknown): string {
  if (typeof raw !== 'string') throw new ApiKeyFormatError('키는 문자열이어야 합니다.');
  const key = raw.trim();
  if (key.length < 20 || key.length > 512) throw new ApiKeyFormatError('키 길이가 올바르지 않습니다.');
  if (!/^[\x21-\x7e]+$/.test(key)) throw new ApiKeyFormatError('키에 허용되지 않는 문자가 있습니다.');
  return key;
}

/**
 * API Key 저장소. 구독용 credentials/ 와 분리된 디렉터리에 safeStorage 로 암호화해 저장한다.
 * 키는 main 프로세스 밖으로 내보내지 않는다. 환경변수·파일·코드에서 키를 읽지 않는다.
 */
export class ApiKeyStore {
  private readonly loaded = new Map<ApiVendorId, string>();

  constructor(private readonly store: SecureStore) {}

  private storeKey(vendor: ApiVendorId): string {
    return `api-key:${vendor}`;
  }

  async status(vendor: ApiVendorId): Promise<ApiKeyStatus> {
    const rec = await this.store.get<StoredKey>(this.storeKey(vendor));
    return rec ? { saved: true, savedAt: rec.savedAt } : { saved: false };
  }

  /** 저장이 성공한 뒤에만 기존 키를 바꾼다. 실패하면 기존 키를 유지한다. */
  async save(vendor: ApiVendorId, raw: unknown, now: () => Date = () => new Date()): Promise<ApiKeyStatus> {
    const key = validateApiKey(raw);
    const savedAt = now().toISOString();
    await this.store.put(this.storeKey(vendor), { key, savedAt } satisfies StoredKey);
    this.forgetLoaded(vendor);
    return { saved: true, savedAt };
  }

  async delete(vendor: ApiVendorId): Promise<boolean> {
    this.forgetLoaded(vendor);
    return this.store.delete(this.storeKey(vendor));
  }

  /** 요청 직전에만 호출한다. 반환값은 헤더에만 쓰고 로그·오류·IPC 응답에 넣지 않는다. */
  async load(vendor: ApiVendorId): Promise<string | null> {
    const rec = await this.store.get<StoredKey>(this.storeKey(vendor));
    if (!rec) return null;
    this.loaded.set(vendor, rec.key);
    registerSecret(rec.key);
    return rec.key;
  }

  private forgetLoaded(vendor: ApiVendorId): void {
    const prev = this.loaded.get(vendor);
    if (prev) unregisterSecret(prev);
    this.loaded.delete(vendor);
  }
}
