import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecureStore, SecureStoreUnavailableError } from '../../src/main/security/secureStore';
import { FakeEncryptor } from '../helpers/harness';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'store-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('SecureStore (가짜 암호화기 — OS Keychain 은 NOT TESTED)', () => {
  it('저장/조회/삭제/개수', async () => {
    const s = new SecureStore(dir, new FakeEncryptor());
    expect(await s.get('k')).toBeNull();
    await s.put('k', { a: 1 });
    expect(await s.get('k')).toEqual({ a: 1 });
    expect(await s.count()).toBe(1);
    expect(await s.delete('k')).toBe(true);
    expect(await s.delete('k')).toBe(false);
    expect(await s.get('k')).toBeNull();
  });

  it('디스크에 평문이 남지 않고 파일명도 키를 노출하지 않는다', async () => {
    const s = new SecureStore(dir, new FakeEncryptor());
    await s.put('openai-chatgpt:cred:client:sub', { access_token: 'PLAINTEXT_CANARY_TOKEN' });
    const names = await readdir(dir);
    expect(names.join()).not.toContain('openai');
    for (const n of names) {
      expect((await readFile(join(dir, n))).toString('utf8')).not.toContain('PLAINTEXT_CANARY_TOKEN');
    }
  });

  it('파일 권한은 0600 이고 임시 파일이 남지 않는다', async () => {
    const s = new SecureStore(dir, new FakeEncryptor());
    await s.put('k', 1);
    const names = await readdir(dir);
    expect(names.every((n) => n.endsWith('.bin'))).toBe(true);
    const st = await stat(join(dir, names[0] as string));
    expect(st.mode & 0o777).toBe(0o600);
  });

  it.each(['basic_text', 'unknown', 'plaintext'])('안전하지 않은 백엔드(%s)는 거부하고 아무것도 쓰지 않는다', async (backend) => {
    const s = new SecureStore(dir, new FakeEncryptor(backend));
    await expect(s.put('k', 1)).rejects.toBeInstanceOf(SecureStoreUnavailableError);
    await expect(s.get('k')).rejects.toBeInstanceOf(SecureStoreUnavailableError);
    expect(await s.count()).toBe(0);
  });

  it('암호화 사용 불가면 평문 폴백 없이 실패한다', async () => {
    const enc = new FakeEncryptor();
    enc.available = false;
    const s = new SecureStore(dir, enc);
    await expect(s.put('k', 1)).rejects.toBeInstanceOf(SecureStoreUnavailableError);
    expect(await s.count()).toBe(0);
  });

  it('다른 인스턴스(앱 재시작 모사)에서도 읽힌다', async () => {
    await new SecureStore(dir, new FakeEncryptor()).put('k', { v: 2 });
    expect(await new SecureStore(dir, new FakeEncryptor()).get('k')).toEqual({ v: 2 });
  });
});
