import type { EducationRepository } from './repository';
import type { EducationSnapshot } from '../../shared/m2Types';
import { validateSnapshot } from './validate';

export class MemoryEducationRepository implements EducationRepository {
  private data: EducationSnapshot;

  constructor(initial: EducationSnapshot) {
    this.data = validateSnapshot(structuredClone(initial));
  }

  async load(): Promise<EducationSnapshot> {
    return structuredClone(this.data);
  }

  async save(snapshot: EducationSnapshot): Promise<void> {
    this.data = validateSnapshot(structuredClone(snapshot));
  }
}
