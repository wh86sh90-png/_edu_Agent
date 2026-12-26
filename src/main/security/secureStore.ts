import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** OS 보안 저장소 기반 암호화 어댑터. 운영 구현은 Electron safeStorage(비동기 API)이며 테스트에서는 가짜를 주입한다. */
export interface Encryptor {
  isAvailable(): Promise<boolean>;
  /** 예: keychain, dpapi, gnome_libsecret, kwallet6, basic_text */
  backend(): string;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(cipher: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export class SecureStoreUnavailableError extends Error {
  constructor(reason: string) {
    super(`보안 저장소를 사용할 수 없습니다: ${reason}`);
    this.name = 'SecureStoreUnavailableError';
  }
}

const INSECURE_BACKENDS = new Set(['basic_text', 'unknown', 'plaintext']);

export class SecureStore {
  constructor(
    private readonly dir: string,
    private readonly encryptor: Encryptor,
  ) {}

  async assertAvailable(): Promise<void> {
    const backend = this.encryptor.backend();
    if (INSECURE_BACKENDS.has(backend)) {
      throw new SecureStoreUnavailableError(`암호화 백엔드가 안전하지 않음(${backend}). 평문 폴백은 허용하지 않는다.`);
    }
    if (!(await this.encryptor.isAvailable())) {
      throw new SecureStoreUnavailableError('OS 보안 저장소 사용 불가');
    }
  }

  private fileFor(key: string): string {
    const name = createHash('sha256').update(key).digest('hex');
    return join(this.dir, `${name}.bin`);
  }

  async put(key: string, value: unknown): Promise<void> {
    await this.assertAvailable();
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const encrypted = await this.encryptor.encrypt(JSON.stringify({ key, value }));
    const target = this.fileFor(key);
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, encrypted, { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, target);
  }

  async get<T>(key: string): Promise<T | null> {
    await this.assertAvailable();
    let raw: Buffer;
    try {
      raw = await readFile(this.fileFor(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    const { result, shouldReEncrypt } = await this.encryptor.decrypt(raw);
    const parsed = JSON.parse(result) as { key: string; value: T };
    if (parsed.key !== key) return null;
    if (shouldReEncrypt) await this.put(key, parsed.value);
    return parsed.value;
  }

  async delete(key: string): Promise<boolean> {
    try {
      await rm(this.fileFor(key));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }

  async count(): Promise<number> {
    try {
      return (await readdir(this.dir)).filter((n) => n.endsWith('.bin')).length;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw e;
    }
  }
}
