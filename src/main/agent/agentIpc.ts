import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { AGENT_IPC } from '../../shared/agentIpc';
import type { AgentRuntime } from './runtime';

const wrap = async <T>(fn: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '실패' };
  }
};

export function registerAgentIpc(runtime: AgentRuntime, isAllowedSender: (e: IpcMainInvokeEvent) => boolean): void {
  const guard = (e: IpcMainInvokeEvent) => {
    if (!isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
  };
  ipcMain.handle(AGENT_IPC.env, (e) => {
    guard(e);
    return wrap(() => runtime.env());
  });
  ipcMain.handle(AGENT_IPC.saveCredentials, (e, userId: unknown, password: unknown) => {
    guard(e);
    return wrap(() => runtime.saveCredentials(userId, password));
  });
  ipcMain.handle(AGENT_IPC.precheckCredentials, (e) => {
    guard(e);
    return wrap(() => runtime.precheckCredentials());
  });
  ipcMain.handle(AGENT_IPC.startMock, (e, id: unknown) => {
    guard(e);
    return wrap(() => runtime.startMock(id));
  });
  ipcMain.handle(AGENT_IPC.startLive, (e, request: unknown, goal: unknown) => {
    guard(e);
    return wrap(() => runtime.startLive(request, goal));
  });
  ipcMain.handle(AGENT_IPC.resumeRecovered, (e, taskId: unknown) => {
    guard(e);
    return wrap(() => runtime.resumeRecovered(taskId));
  });
  ipcMain.handle(AGENT_IPC.pause, (e) => {
    guard(e);
    return wrap(() => runtime.pause());
  });
  ipcMain.handle(AGENT_IPC.resume, (e) => {
    guard(e);
    return wrap(() => runtime.resume());
  });
  ipcMain.handle(AGENT_IPC.stop, (e) => {
    guard(e);
    return wrap(() => runtime.stopTask());
  });
  ipcMain.handle(AGENT_IPC.takeOver, (e) => {
    guard(e);
    return wrap(() => runtime.takeOver());
  });
  ipcMain.handle(AGENT_IPC.release, (e) => {
    guard(e);
    return wrap(() => runtime.release());
  });
  ipcMain.handle(AGENT_IPC.decide, (e, id: unknown, approved: unknown) => {
    guard(e);
    return wrap(() => runtime.decide(id, approved));
  });
  ipcMain.handle(AGENT_IPC.status, (e) => {
    guard(e);
    return wrap(() => runtime.status());
  });
  ipcMain.handle(AGENT_IPC.setLimits, (e, raw: unknown) => {
    guard(e);
    return wrap(() => runtime.setLimits(typeof raw === 'object' && raw ? raw : {}));
  });
}
