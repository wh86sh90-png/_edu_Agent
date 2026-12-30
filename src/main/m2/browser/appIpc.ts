import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { M2_BROWSER_IPC } from '../../../shared/m2BrowserIpc';
import type { M2AppBrowserRuntime } from './appRuntime';

const wrap = async <T>(fn: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '실패' };
  }
};

export function registerM2BrowserIpc(
  runtime: M2AppBrowserRuntime,
  isAllowedSender: (e: IpcMainInvokeEvent) => boolean,
  onInstitutionLaunch?: (webContentsId: number) => void,
): void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
  };
  const sessionIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || !value) throw new Error('로그인이 필요합니다.');
    return value;
  };

  ipcMain.handle(M2_BROWSER_IPC.institutions, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.institutions(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.launch, (e, sessionId: unknown, institutionId: unknown) => {
    guard(e);
    return wrap(() => {
      if (typeof institutionId !== 'string' || !institutionId) throw new Error('연수기관을 선택하세요');
      onInstitutionLaunch?.(e.sender.id);
      return runtime.launch(sessionIdOf(sessionId), e.sender.id, institutionId);
    });
  });
  ipcMain.handle(M2_BROWSER_IPC.status, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.status(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.beginLogin, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.beginLogin(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.confirmLogin, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.confirmLogin(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.mockLogin, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.mockLogin(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.search, (e, sessionId: unknown, query: unknown) => {
    guard(e);
    return wrap(() => runtime.search(sessionIdOf(sessionId), e.sender.id, typeof query === 'string' ? query : ''));
  });
  ipcMain.handle(M2_BROWSER_IPC.myRoom, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.myRoom(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.pause, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.pause(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.resume, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.resume(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.stop, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.stop(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.takeOver, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.takeOver(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.release, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.release(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_BROWSER_IPC.lookups, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.lookups(sessionIdOf(sessionId), e.sender.id));
  });
}
