import type { EducationSnapshot } from '../../shared/m2Types';

/** 업무 서비스는 이 인터페이스에만 의존한다. M5에서는 중앙 서버 저장소로 교체한다. */
export interface EducationRepository {
  load(): Promise<EducationSnapshot>;
  save(snapshot: EducationSnapshot): Promise<void>;
}
