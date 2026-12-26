import type { SecureStore } from '../security/secureStore';

export interface LmsCredentials {
  userId: string;
  password: string;
}

/**
 * 모의 LMS 가상 로그인 자격증명 저장소. safeStorage 로 암호화해 저장하고, 값은 로그인 도구만 읽는다.
 * 렌더러·모델·이력·로그에는 값을 내보내지 않는다.
 */
export class LmsCredentialStore {
  constructor(private readonly store: SecureStore) {}

  async save(c: LmsCredentials): Promise<void> {
    if (!c.userId || !c.password) throw new Error('자격증명이 비어 있습니다');
    await this.store.put('mock-lms-login', c);
  }

  async load(): Promise<LmsCredentials | null> {
    const raw = await this.store.get<LmsCredentials>('mock-lms-login');
    if (!raw) return null;
    return typeof raw.userId === 'string' && typeof raw.password === 'string' ? raw : null;
  }

  async saved(): Promise<boolean> {
    return (await this.load()) !== null;
  }
}
