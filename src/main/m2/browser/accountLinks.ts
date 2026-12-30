import { seedMockInstitution } from '../../../mock-institution/data';
import type { MockInstitutionVariant } from '../../../mock-institution/types';

/** 앱 사용자와 모의 기관 계정 연결. 비밀번호는 Main에만 두고 화면에 넘기지 않는다. */
export interface InstitutionAccountLink {
  institutionId: string;
  userId: string;
  institutionAccountId: string;
  variant: MockInstitutionVariant;
}

const LINKS: InstitutionAccountLink[] = [
  { institutionId: 'inst-danjae-mock', userId: 'user-learner-1', institutionAccountId: 'learner-a', variant: 'portal-a' },
  { institutionId: 'inst-danjae-mock', userId: 'user-learner-2', institutionAccountId: 'learner-a2', variant: 'portal-a' },
  { institutionId: 'inst-other-mock', userId: 'user-learner-2', institutionAccountId: 'learner-b', variant: 'portal-b' },
];

export function accountLink(institutionId: string, userId: string): InstitutionAccountLink | undefined {
  return LINKS.find((row) => row.institutionId === institutionId && row.userId === userId);
}

export function mockPasswordFor(variant: MockInstitutionVariant, accountId: string): string {
  const user = seedMockInstitution(variant).users.find((row) => row.id === accountId);
  if (!user) throw new Error('연결된 기관 계정이 없습니다');
  return user.password;
}
