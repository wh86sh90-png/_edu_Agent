import type { BrowserEngine } from '../../browser/engine';
import type { PageSnapshot } from '../../browser/types';
import type { CourseSearchHit, InstitutionBrowserProfile, LoginState, MyRoomRow, ScreenKind } from './types';
import { BrowserLookupError } from './types';

export interface ScreenRecognition {
  screen: ScreenKind;
  loginState: LoginState;
  snapshot: PageSnapshot;
  courses: CourseSearchHit[];
  myRoom: MyRoomRow[];
  tableCount: number;
  institutionAccount: string | null;
  loggedInMarker: boolean;
}

function pathnameOf(url: string): string {
  try {
    return new URL(url, 'http://127.0.0.1').pathname;
  } catch {
    return '';
  }
}

export function classifyScreen(url: string, text: string, hasPassword: boolean, profile: InstitutionBrowserProfile): ScreenKind {
  const path = pathnameOf(url.startsWith('http') ? url : `${profile.allowedOrigin}${url}`);
  if (profile.expiredNotice.test(text) || /expired=1/.test(url)) return 'expired';
  if (path === profile.loginPath || hasPassword) return 'login';
  if (path === profile.searchPath) return 'search';
  if (path === profile.myRoomPath) return 'my_room';
  if (profile.allowedPathPatterns.some((re) => re.test(path)) && path !== '/' && path !== '/health') return 'course';
  return 'other';
}

function parseCourseId(href: string | null, text: string): string {
  const fromHref = href ? /\/(?:courses|item)\/([A-Z]-\d{3})/.exec(href)?.[1] : undefined;
  if (fromHref) return fromHref;
  return /[A-Z]-\d{3}/.exec(text)?.[0] ?? '';
}

export function parseSearchTables(tables: Array<Array<Array<{ text: string; href: string | null }>>>): CourseSearchHit[] {
  const hits: CourseSearchHit[] = [];
  for (const table of tables) {
    for (const row of table) {
      const id = parseCourseId(row[0]?.href ?? null, row[1]?.text ?? '');
      if (!id) continue;
      hits.push({
        externalCourseId: id,
        title: row[0]?.text ?? '',
        educationYear: Number.parseInt(row[2]?.text ?? '', 10) || 0,
        hours: Number.parseInt(row[3]?.text ?? '', 10) || 0,
      });
    }
  }
  return hits;
}

export function parseMyRoomTables(tables: Array<Array<Array<{ text: string; href: string | null }>>>): MyRoomRow[] {
  const rows: MyRoomRow[] = [];
  for (const table of tables) {
    for (const row of table) {
      const id = parseCourseId(row[0]?.href ?? null, row[1]?.text ?? '');
      if (!id) continue;
      const progressText = row[2]?.text ?? '';
      const progressPercent = progressText === '미확인' ? null : Number.parseInt(progressText.replace('%', ''), 10);
      const year = Number.parseInt(row[4]?.text ?? '', 10);
      rows.push({
        externalCourseId: id,
        title: row[0]?.text ?? '',
        progressPercent: progressPercent === null || Number.isFinite(progressPercent) ? progressPercent : null,
        completed: (row[3]?.text ?? '') === '이수',
        educationYear: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null,
      });
    }
  }
  return rows;
}

export async function recognizeScreen(engine: BrowserEngine, profile: InstitutionBrowserProfile): Promise<ScreenRecognition> {
  let snapshot: PageSnapshot;
  try {
    snapshot = await engine.snapshot();
  } catch (e) {
    throw new BrowserLookupError('recognition_failed', e instanceof Error ? e.message : '화면 인식에 실패했습니다');
  }
  const hasPassword = await engine.hasPasswordField();
  const screen = classifyScreen(snapshot.url, snapshot.text, hasPassword, profile);
  const loggedInMarker = (await engine.countSelector(profile.loggedInMarkerSelector)) > 0;
  const institutionAccount = loggedInMarker ? await engine.readAttribute(profile.institutionAccountSelector, 'data-institution-account') : null;
  let loginState: LoginState = 'auth_required';
  if (screen === 'expired' || profile.expiredNotice.test(snapshot.text)) loginState = 'expired';
  else if (screen === 'login' || hasPassword) loginState = 'logged_out';
  else if (loggedInMarker && institutionAccount) loginState = 'logged_in';
  else if (screen === 'search' || screen === 'my_room' || screen === 'course') loginState = 'auth_required';

  let courses: CourseSearchHit[] = [];
  let myRoom: MyRoomRow[] = [];
  let tableCount = 0;
  if (screen === 'search' || screen === 'my_room') {
    const tables = await engine.readVisibleTables();
    tableCount = tables.length;
    if (screen === 'search') courses = parseSearchTables(tables);
    if (screen === 'my_room') myRoom = parseMyRoomTables(tables);
  }
  return { screen, loginState, snapshot, courses, myRoom, tableCount, institutionAccount, loggedInMarker };
}

export function assertLookupScreen(recognized: ScreenRecognition, expected: 'search' | 'my_room'): void {
  if (recognized.screen !== expected) {
    throw new BrowserLookupError('recognition_failed', '기대한 업무 화면을 인식하지 못했습니다');
  }
  if (recognized.tableCount < 1) {
    throw new BrowserLookupError('recognition_failed', '업무 목록을 인식하지 못했습니다');
  }
}
