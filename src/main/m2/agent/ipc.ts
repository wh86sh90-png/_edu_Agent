import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { M2_AGENT_IPC } from '../../../shared/m2AgentIpc';
import type { M2EducationAgentRuntime } from './runtime';

const wrap = async <T>(fn: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '실패' };
  }
};

export function registerM2AgentIpc(runtime: M2EducationAgentRuntime, isAllowedSender: (e: IpcMainInvokeEvent) => boolean): void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
  };
  const sessionIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || !value) throw new Error('로그인이 필요합니다.');
    return value;
  };

  ipcMain.handle(M2_AGENT_IPC.ask, (e, sessionId: unknown, request: unknown) => {
    guard(e);
    return wrap(() => runtime.ask(sessionIdOf(sessionId), e.sender.id, typeof request === 'string' ? request : ''));
  });
  ipcMain.handle(M2_AGENT_IPC.status, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.status(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_AGENT_IPC.pause, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.pause(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_AGENT_IPC.resume, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.resume(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_AGENT_IPC.stop, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.stop(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_AGENT_IPC.takeOver, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.takeOver(sessionIdOf(sessionId), e.sender.id));
  });
  ipcMain.handle(M2_AGENT_IPC.release, (e, sessionId: unknown) => {
    guard(e);
    return wrap(() => runtime.release(sessionIdOf(sessionId), e.sender.id));
  });
}
