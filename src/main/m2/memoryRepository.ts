import type { EducationRepository } from './repository';
import type { EducationSnapshot } from '../../shared/m2Types';
import { validateSnapshot } from './validate';

export class MemoryEducationRepository implements EducationRepository {
  private data: EducationSnapshot;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(initial: EducationSnapshot) {
    this.data = validateSnapshot(structuredClone(initial));
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  load(): Promise<EducationSnapshot> {
    return this.serialize(async () => structuredClone(this.data));
  }

  save(snapshot: EducationSnapshot): Promise<void> {
    return this.serialize(async () => {
      this.data = validateSnapshot(structuredClone(snapshot));
    });
  }
}
