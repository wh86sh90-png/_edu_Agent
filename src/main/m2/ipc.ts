import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { M2_IPC } from '../../shared/m2Ipc';
import type { InstitutionFeature } from '../../shared/m2Types';
import type { M2Runtime } from './runtime';

const wrap = async <T>(fn: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '실패' };
  }
};

export function registerM2Ipc(
  runtime: M2Runtime,
  isAllowedSender: (e: IpcMainInvokeEvent) => boolean,
  onLogout?: (webContentsId: number) => Promise<void> | void,
): void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
  };
  const svc = runtime.service;

  ipcMain.handle(M2_IPC.env, (e) => {
    guard(e);
    return wrap(() => runtime.env());
  });
  ipcMain.handle(M2_IPC.login, (e, loginId: unknown, password: unknown) => {
    guard(e);
    return wrap(async () => {
      if (typeof loginId !== 'string' || typeof password !== 'string') throw new Error('로그인 입력 오류');
      const view = await svc.login(e.sender.id, loginId, password);
      await onLogout?.(e.sender.id);
      return view;
    });
  });
  ipcMain.handle(M2_IPC.logout, (e) => {
    guard(e);
    return wrap(async () => {
      svc.logout(e.sender.id);
      await onLogout?.(e.sender.id);
    });
  });
  ipcMain.handle(M2_IPC.session, (e) => {
    guard(e);
    return wrap(() => svc.current(e.sender.id));
  });
  ipcMain.handle(M2_IPC.admin, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => svc.listAdmin(String(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_IPC.saveTopic, (e, sessionId: unknown, input: unknown) => {
    guard(e);
    return wrap(() => svc.saveTopic(String(sessionId), e.sender.id, input as Parameters<typeof svc.saveTopic>[2]));
  });
  ipcMain.handle(M2_IPC.registerCourse, (e, sessionId: unknown, input: unknown) => {
    guard(e);
    return wrap(() => svc.registerCourse(String(sessionId), e.sender.id, input as Parameters<typeof svc.registerCourse>[2]));
  });
  ipcMain.handle(M2_IPC.recognize, (e, sessionId: unknown, topicId: unknown, courseId: unknown) => {
    guard(e);
    return wrap(() => svc.recognizeCourse(String(sessionId), e.sender.id, String(topicId), String(courseId)));
  });
  ipcMain.handle(M2_IPC.capability, (e, sessionId: unknown, institutionId: unknown, feature: unknown, allowed: unknown) => {
    guard(e);
    return wrap(() => svc.setCapability(String(sessionId), e.sender.id, String(institutionId), feature as InstitutionFeature, Boolean(allowed)));
  });
  ipcMain.handle(M2_IPC.myTopics, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => svc.myTopics(String(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_IPC.mockApply, (e, sessionId: unknown, assignmentId: unknown, courseId: unknown) => {
    guard(e);
    return wrap(() => svc.mockApply(String(sessionId), e.sender.id, String(assignmentId), String(courseId)));
  });
  ipcMain.handle(M2_IPC.sync, (e, sessionId: unknown, assignmentId: unknown, courseId: unknown) => {
    guard(e);
    return wrap(() => svc.syncFromMock(String(sessionId), e.sender.id, String(assignmentId), String(courseId)));
  });
  ipcMain.handle(M2_IPC.certificate, (e, sessionId: unknown, assignmentId: unknown, action: unknown, reason: unknown) => {
    guard(e);
    return wrap(() =>
      svc.transitionCertificate(
        String(sessionId),
        e.sender.id,
        String(assignmentId),
        action as 'register' | 'verify' | 'submit' | 'reject',
        typeof reason === 'string' ? reason : undefined,
      ),
    );
  });
  ipcMain.handle(M2_IPC.learningSupport, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => svc.learningSupport(String(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_IPC.setLearningSupport, (e, sessionId: unknown, enabled: unknown) => {
    guard(e);
    return wrap(() => svc.setLearningSupport(String(sessionId), e.sender.id, Boolean(enabled)));
  });
  ipcMain.handle(M2_IPC.requestLearningSupport, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => svc.requestLearningSupport(String(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_IPC.orgSummary, (e, sessionId: unknown, educationYear: unknown) => {
    guard(e);
    return wrap(() => svc.orgSummary(String(sessionId), e.sender.id, Number(educationYear)));
  });
  ipcMain.handle(M2_IPC.setMockState, (e, sessionId: unknown, input: unknown) => {
    guard(e);
    return wrap(async () => {
      const session = svc.current(e.sender.id);
      if (!session || session.sessionId !== String(sessionId)) throw new Error('로그인이 필요합니다.');
      const body = input as {
        adapterId: string;
        userId: string;
        externalCourseId: string;
        educationYear: number;
        applicationStatus?: 'not_applied' | 'pending' | 'applied';
        progressPercent?: number | null;
        completionStatus?: 'not_completed' | 'completed';
        completedAt?: string | null;
      };
      if (session.role !== 'central_admin' && session.userId !== body.userId) {
        throw new Error('다른 사용자의 모의 상태를 바꿀 수 없습니다.');
      }
      const adapter = body.adapterId === runtime.other.adapterId ? runtime.other : runtime.danjae;
      adapter.setOfficialState(body.userId, body.externalCourseId, body.educationYear, {
        ...(body.applicationStatus ? { applicationStatus: body.applicationStatus } : {}),
        ...(body.progressPercent !== undefined ? { progressPercent: body.progressPercent } : {}),
        ...(body.completionStatus ? { completionStatus: body.completionStatus } : {}),
        ...(body.completedAt !== undefined ? { completedAt: body.completedAt } : {}),
      });
    });
  });
}
