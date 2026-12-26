import { safeStorage } from 'electron';
import type { Encryptor } from './secureStore';

/**
 * Electron safeStorage 비동기 API 래퍼. (동기 API는 Electron 46에서 제거 예정)
 * macOS: Keychain, Windows: DPAPI, Linux: Secret Service/kwallet.
 * 주의: macOS Keychain 동작은 Linux VM에서 검증할 수 없으며 사용자 MacBook 실측 전까지 NOT TESTED 이다.
 */
export class ElectronSafeStorageEncryptor implements Encryptor {
  isAvailable(): Promise<boolean> {
    return safeStorage.isAsyncEncryptionAvailable();
  }

  backend(): string {
    if (process.platform === 'linux') return safeStorage.getSelectedStorageBackend();
    if (process.platform === 'darwin') return 'keychain';
    if (process.platform === 'win32') return 'dpapi';
    return 'unknown';
  }

  encrypt(plain: string): Promise<Buffer> {
    return safeStorage.encryptStringAsync(plain);
  }

  async decrypt(cipher: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> {
    const r = await safeStorage.decryptStringAsync(cipher);
    return { result: r.result, shouldReEncrypt: r.shouldReEncrypt };
  }
}
