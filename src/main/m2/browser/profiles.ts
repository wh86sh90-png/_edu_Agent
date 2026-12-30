import type { MockInstitution } from '../../../mock-institution/server';
import { assertMockOrigin } from './liveHosts';
import type { InstitutionBrowserProfile } from './types';

function profileFromMock(
  institutionId: string,
  displayName: string,
  documentedStartUrl: string | null,
  mock: MockInstitution,
  paths: { login: string; search: string; myRoom: string; coursePrefix: string },
): InstitutionBrowserProfile {
  const origin = assertMockOrigin(mock.origin).origin;
  const course = new RegExp(`^${paths.coursePrefix}/[A-Z]-\\d{3}$`);
  return {
    institutionId,
    displayName,
    documentedStartUrl,
    liveAccessEnabled: false,
    allowedOrigin: origin,
    allowedPathPatterns: [/^\/$/, /^\/health$/, new RegExp(`^${paths.login}$`), new RegExp(`^${paths.search}$`), new RegExp(`^${paths.myRoom}$`), course, /^\/logout$/, /^\/signout$/],
    sensitivePathPatterns: [new RegExp(`^${paths.login}$`)],
    loginPath: paths.login,
    searchPath: paths.search,
    myRoomPath: paths.myRoom,
    searchQueryParam: 'q',
    loginUserSelector: 'input[name=user]',
    loginPasswordSelector: 'input[name=pass]',
    loginSubmitSelector: 'button[type=submit]',
    searchInputSelector: 'input[name=q]',
    searchSubmitSelector: 'form button[type=submit]',
    expiredNotice: /로그인이 만료/,
    personalLabels: ['이름', '교직원번호', '나이스', 'NEIS', '연락처', '이메일'],
    institutionAccountSelector: '[data-institution-account]',
    loggedInMarkerSelector: '[data-login-complete="1"]',
  };
}

/** 첫 실제 대상은 문서에만 두고, 실행 주소는 모의 기관이다. */
export function mockPortalAProfile(mock: MockInstitution): InstitutionBrowserProfile {
  return profileFromMock('mock-portal-a', '모의 연수 포털 A', 'https://edu.cbe.go.kr/', mock, {
    login: '/login',
    search: '/search',
    myRoom: '/my-room',
    coursePrefix: '/courses',
  });
}

export function mockPortalBProfile(mock: MockInstitution): InstitutionBrowserProfile {
  return profileFromMock('mock-portal-b', '모의 연수 포털 B', null, mock, {
    login: '/signin',
    search: '/catalog',
    myRoom: '/learning',
    coursePrefix: '/item',
  });
}
