import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { JsonEducationRepository } from '../../src/main/m2/jsonRepository';
import { M2Runtime } from '../../src/main/m2/runtime';
import { seedEducation } from '../../src/main/m2/seed';
import type { EducationSnapshot } from '../../src/shared/m2Types';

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

  it('같은 외부 과정 ID가 여러 연도에 있으면 확인된 연도만 연결하고 미확인·복수 후보는 미연결이다', async () => {
    const admin = await runtime.service.login(31, 'admin', 'mock-admin-pass');
    const added = await runtime.service.registerCourse(admin.sessionId, 31, {
      institutionId: 'inst-danjae-mock',
      externalCourseId: 'P-201',
      educationYear: 2027,
      title: '개인정보 보호 연수 2027',
      hours: 2,
    });
    const learner = await runtime.service.login(32, 'learner1', 'mock-learner-pass');
    await browser.launch(learner.sessionId, 32, 'inst-danjae-mock');
    await browser.beginLogin(learner.sessionId, 32);
    await browser.mockLogin(learner.sessionId, 32);
    const search = await browser.search(learner.sessionId, 32, '개인정보');
    expect(search.courses[0]?.educationYear).toBe(2026);
    expect(search.courses[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    expect(search.courses[0]?.linkedCourseId).not.toBe(added.id);
    const room = await browser.myRoom(learner.sessionId, 32);
    expect(room.myRoom[0]?.educationYear).toBe(2026);
    expect(room.myRoom[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    const courses = await runtime.service.listCourses();
    const { linkCourseId } = await import('../../src/main/m2/browser/courseLink');
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', 2027)).toBe(added.id);
    expect(linkCourseId(courses, 'inst-danjae-mock', 'P-201', null)).toBeNull();
  });

  it('기관 전환·로그아웃 중 이전 조회는 현재 세션에 남지 않는다', async () => {
    const learner = await runtime.service.login(41, 'learner1', 'mock-learner-pass');
    await browser.launch(learner.sessionId, 41, 'inst-danjae-mock');
    await browser.beginLogin(learner.sessionId, 41);
    await browser.mockLogin(learner.sessionId, 41);
    const first = await browser.search(learner.sessionId, 41, '개인정보');
    expect(first.courses[0]?.title).toBe('개인정보 보호 연수');
    browser.setMockLatencyForTest(350);
    const pending = browser.search(learner.sessionId, 41, '개인정보').then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    await browser.closeFor(41);
    const interrupted = await pending;
    expect(interrupted.ok).toBe(false);
    expect(interrupted.ok ? '' : interrupted.error instanceof Error ? interrupted.error.message : '').toMatch(/세션이 변경|브라우저/);
    const afterClose = await browser.lookups(learner.sessionId, 41);
    expect(afterClose.some((row) => row.status === 'success' && row.kind === 'search' && row.id !== first.id)).toBe(false);

    const other = await runtime.service.login(42, 'learner2', 'mock-learner-pass');
    await browser.launch(other.sessionId, 42, 'inst-danjae-mock');
    await browser.beginLogin(other.sessionId, 42);
    await browser.mockLogin(other.sessionId, 42);
    const otherLookups = await browser.lookups(other.sessionId, 42);
    expect(otherLookups.every((row) => !afterClose.some((mine) => mine.id === row.id))).toBe(true);
    expect(JSON.stringify(otherLookups)).not.toContain('개인정보 보호 연수');
    const switched = await browser.launch(other.sessionId, 42, 'inst-other-mock');
    expect(switched.institutionId).toBe('inst-other-mock');
    await expect(browser.search(other.sessionId, 42, '정보보안')).rejects.toThrow('로그인 확인 전');
  });

  it('기존 M2-1 스키마 3 저장본에서 이수·이수증·제출을 보존하고 모의 과정 연결이 된다', async () => {
    await browser.stopAll();
    const file = join(dir, 'm2', 'education.json');
    await mkdir(join(dir, 'm2'), { recursive: true });
    const current = seedEducation();
    const { browserLookups: _lookups, ...legacy } = current;
    const stored: EducationSnapshot = {
      ...legacy,
      browserLookups: [],
      records: current.records.map((record, index) => (index === 0
        ? {
            ...record,
            courseId: 'course-danjae-privacy-2026',
            topicSubmission: {
              status: 'submitted',
              evidenceCourseId: 'course-danjae-privacy-2026',
              submittedAt: '2026-05-04T00:00:00.000Z',
            },
          }
        : record)),
      courseResults: [{
        id: 'result-user-learner-1-course-danjae-privacy-2026',
        userId: 'user-learner-1',
        courseId: 'course-danjae-privacy-2026',
        applicationStatus: 'applied',
        progressPercent: 100,
        completionStatus: 'completed',
        completedAt: '2026-05-01T00:00:00+09:00',
        certificate: {
          status: 'submitted',
          fileName: 'mock-certificate.pdf',
          registeredAt: '2026-05-02T00:00:00.000Z',
          verifiedAt: '2026-05-03T00:00:00.000Z',
          submittedAt: '2026-05-04T00:00:00.000Z',
          rejectedAt: null,
          rejectionReason: null,
          source: 'user_manual',
          checkedAt: '2026-05-04T00:00:00.000Z',
        },
        progressSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        completionSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        applicationSource: { source: 'mock', checkedAt: '2026-05-01T00:00:00.000Z' },
        updatedAt: '2026-05-04T00:00:00.000Z',
      }],
      courses: [
        ...current.courses,
        {
          id: 'course-portal-a-p201-2027',
          institutionId: 'inst-danjae-mock',
          externalCourseId: 'P-201',
          educationYear: 2027,
          title: '개인정보 보호 연수 2027',
          hours: 2,
          source: 'mock',
          checkedAt: current.courses[0]!.checkedAt,
        },
      ],
    };
    const { browserLookups: _again, ...withoutLookups } = stored;
    await writeFile(file, JSON.stringify(withoutLookups));
    runtime = new M2Runtime(dir);
    browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
    const before = JSON.parse(await readFile(file, 'utf8')) as EducationSnapshot;
    expect(before.schemaVersion).toBe(3);
    expect(before.browserLookups).toBeUndefined();
    const learner = await runtime.service.login(51, 'learner1', 'mock-learner-pass');
    await browser.launch(learner.sessionId, 51, 'inst-danjae-mock');
    await browser.beginLogin(learner.sessionId, 51);
    await browser.mockLogin(learner.sessionId, 51);
    const search = await browser.search(learner.sessionId, 51, '개인정보');
    expect(search.courses[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    const room = await browser.myRoom(learner.sessionId, 51);
    expect(room.myRoom[0]?.linkedCourseId).toBe('course-portal-a-p201-2026');
    const after = await new JsonEducationRepository(file, () => seedEducation()).load();
    expect(after.schemaVersion).toBe(3);
    expect(after.courses.filter((c) => c.externalCourseId === 'DJ-PRIV-01' || c.id === 'course-portal-a-p201-2027')).toHaveLength(2);
    expect(after.courseResults).toEqual(stored.courseResults);
    expect(after.records[0]?.topicSubmission).toEqual(stored.records[0]?.topicSubmission);
    expect(after.records[0]?.courseId).toBe('course-danjae-privacy-2026');
    expect(after.browserLookups.some((row) => row.status === 'success' && row.kind === 'search')).toBe(true);
  });
});
