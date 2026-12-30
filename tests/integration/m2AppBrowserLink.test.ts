import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { JsonEducationRepository } from '../../src/main/m2/jsonRepository';
import { M2Runtime } from '../../src/main/m2/runtime';
import { seedEducation } from '../../src/main/m2/seed';

let dir: string;
let runtime: M2Runtime;
let browser: M2AppBrowserRuntime;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'm2-app-'));
  runtime = new M2Runtime(dir);
  browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
});

afterEach(async () => {
  await browser.stopAll().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

describe('M2-3 앱과 브라우저 연결', () => {
  it('로그인 확인 후 검색·학습방을 조회하고 실패는 정상 실적으로 저장하지 않는다', async () => {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const before = await new JsonEducationRepository(join(dir, 'm2', 'education.json'), () => seedEducation()).load();
    await expect(browser.search(learner.sessionId, 11, '개인정보')).rejects.toThrow('브라우저를 먼저 실행하세요');
    await browser.launch(learner.sessionId, 11, 'inst-danjae-mock');
    await expect(browser.search(learner.sessionId, 11, '개인정보')).rejects.toThrow('로그인 확인 전');
    await browser.beginLogin(learner.sessionId, 11);
    const logged = await browser.mockLogin(learner.sessionId, 11);
    expect(logged.loginState).toBe('logged_in');
    expect(logged.identityConfirmed).toBe(true);
    const search = await browser.search(learner.sessionId, 11, '개인정보');
    expect(search.status).toBe('success');
    expect(search.source).toBe('mock');
    expect(search.courses[0]?.externalCourseId).toBe('P-201');
    expect(search.courses[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    expect(JSON.stringify(search)).not.toContain('mock-portal-pass-a');
    expect(JSON.stringify(search)).not.toContain('가상학습자A');
    const room = await browser.myRoom(learner.sessionId, 11);
    expect(room.myRoom[0]).toMatchObject({ externalCourseId: 'P-201', progressPercent: null, linkedCourseId: 'course-portal-a-p201-2026' });
    await browser.pause(learner.sessionId, 11);
    await expect(browser.search(learner.sessionId, 11, '개인정보')).rejects.toThrow('일시정지');
    await browser.resume(learner.sessionId, 11);
    await browser.takeOver(learner.sessionId, 11);
    await expect(browser.myRoom(learner.sessionId, 11)).rejects.toThrow('제어권');
    await browser.release(learner.sessionId, 11);
    const lookups = await browser.lookups(learner.sessionId, 11);
    expect(lookups.some((row) => row.status === 'failed' && row.failureReason)).toBe(true);
    expect(lookups.filter((row) => row.status === 'failed').every((row) => row.courses.length === 0 && row.myRoom.length === 0)).toBe(true);
    const after = await new JsonEducationRepository(join(dir, 'm2', 'education.json'), () => seedEducation()).load();
    expect(after.courseResults).toEqual(before.courseResults);
    expect(after.records).toEqual(before.records);
    expect(after.schemaVersion).toBe(3);
  });

  it('다른 사용자 세션과 관리자, 미연결 계정은 브라우저를 쓰지 못한다', async () => {
    const learner = await runtime.service.login(21, 'learner1', 'mock-learner-pass');
    const other = await runtime.service.login(22, 'learner2', 'mock-learner-pass');
    await browser.launch(learner.sessionId, 21, 'inst-danjae-mock');
    await expect(browser.status(learner.sessionId, 22)).rejects.toThrow('로그인');
    await expect(browser.launch(other.sessionId, 22, 'inst-danjae-mock')).resolves.toMatchObject({ institutionId: 'inst-danjae-mock' });
    const learnerLookups = await browser.lookups(learner.sessionId, 21);
    const otherLookups = await browser.lookups(other.sessionId, 22);
    expect(learnerLookups.every((row) => row.institutionId === 'inst-danjae-mock')).toBe(true);
    expect(otherLookups.every((row) => !learnerLookups.some((mine) => mine.id === row.id))).toBe(true);
    await expect(browser.launch(learner.sessionId, 21, 'inst-other-mock')).rejects.toThrow('연결되어 있지 않습니다');
    const admin = await runtime.service.login(23, 'admin', 'mock-admin-pass');
    await expect(browser.institutions(admin.sessionId, 23)).rejects.toThrow('일반 사용자만');
  });

  it('스키마 3 저장본에 조회 필드가 없어도 기존 기록을 보존한다', async () => {
    const file = join(dir, 'legacy.json');
    const current = seedEducation();
    const { browserLookups: _lookups, ...legacy } = current;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, JSON.stringify(legacy));
    const loaded = await new JsonEducationRepository(file, () => seedEducation()).load();
    expect(loaded.schemaVersion).toBe(3);
    expect(loaded.browserLookups).toEqual([]);
    expect(loaded.records).toHaveLength(current.records.length);
    expect(loaded.courses.some((c) => c.externalCourseId === 'DJ-PRIV-01')).toBe(true);
  });
});
