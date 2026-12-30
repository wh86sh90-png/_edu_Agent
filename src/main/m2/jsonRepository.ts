import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { EducationRepository } from './repository';
import type { EducationSnapshot } from '../../shared/m2Types';
import { validateSnapshot } from './validate';

export class EducationStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EducationStoreError';
  }
}

/**
 * 로컬 JSON 저장소.
 * 파일이 없으면 초기 스냅샷을 한 번만 기록한다.
 * 읽기·검증·저장에 실패하면 기존 파일을 초기화하거나 덮어쓰지 않는다.
 */
export class JsonEducationRepository implements EducationRepository {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly seed: () => EducationSnapshot,
  ) {}

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  load(): Promise<EducationSnapshot> {
    return this.serialize(() => this.read());
  }

  private async read(): Promise<EducationSnapshot> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        const seeded = validateSnapshot(this.seed());
        await this.write(seeded);
        return structuredClone(seeded);
      }
      throw new EducationStoreError('교육 관리 데이터를 읽지 못했습니다. 기존 파일은 변경하지 않았습니다.');
    }
    try {
      const parsed = JSON.parse(raw) as { schemaVersion?: number };
      const valid = validateSnapshot(parsed);
      if (parsed.schemaVersion !== valid.schemaVersion) await this.write(valid);
      return valid;
    } catch (e) {
      const detail = e instanceof Error ? e.message : '검증 실패';
      throw new EducationStoreError(`교육 관리 데이터가 손상되어 작업을 중단했습니다. 기존 파일은 변경하지 않았습니다. (${detail})`);
    }
  }

  save(snapshot: EducationSnapshot): Promise<void> {
    return this.serialize(() => this.write(snapshot));
  }

  private async write(snapshot: EducationSnapshot): Promise<void> {
    const valid = validateSnapshot(snapshot);
    const tmp = `${this.file}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      const handle = await open(tmp, 'w', 0o600);
      try {
        await handle.writeFile(JSON.stringify(valid, null, 2));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, this.file);
    } catch {
      throw new EducationStoreError('교육 관리 데이터를 저장하지 못했습니다. 기존 파일은 변경하지 않았습니다.');
    }
  }
}
