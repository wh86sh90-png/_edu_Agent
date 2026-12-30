import { assertMockOrigin } from './liveHosts';
import type { InstitutionBrowserProfile } from './types';

export interface RegisteredMockInstitution {
  institutionId: string;
  allowedOrigin: string;
}

/** 모의 기관 등록부. 세션을 열 때도 등록 여부와 루프백 주소를 다시 검사한다. */
export class MockInstitutionRegistry {
  private readonly items = new Map<string, RegisteredMockInstitution>();

  register(profile: InstitutionBrowserProfile): RegisteredMockInstitution {
    if (profile.liveAccessEnabled) throw new Error('실제 기관 접속은 허용되지 않습니다');
    const origin = assertMockOrigin(profile.allowedOrigin).origin;
    if (!profile.institutionId.startsWith('mock-')) throw new Error('모의 기관만 등록할 수 있습니다');
    const row = { institutionId: profile.institutionId, allowedOrigin: origin };
    this.items.set(profile.institutionId, row);
    return row;
  }

  require(profile: InstitutionBrowserProfile): RegisteredMockInstitution {
    if (profile.liveAccessEnabled) throw new Error('실제 기관 접속은 허용되지 않습니다');
    const origin = assertMockOrigin(profile.allowedOrigin).origin;
    if (!profile.institutionId.startsWith('mock-')) throw new Error('모의 기관만 세션을 열 수 있습니다');
    const row = this.items.get(profile.institutionId);
    if (!row) throw new Error('등록되지 않은 모의 기관입니다');
    if (row.allowedOrigin !== origin) throw new Error('등록된 모의 기관 주소와 다릅니다');
    return row;
  }

  has(institutionId: string): boolean {
    return this.items.has(institutionId);
  }
}
