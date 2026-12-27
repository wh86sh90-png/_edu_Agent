import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type RunKind } from '../shared/ipc';
import { API_IPC, type ApiRunKind, type ApiVendorId } from '../shared/apiIpc';
import { AGENT_IPC } from '../shared/agentIpc';

/** renderer 에는 고정된 최소 API 만 노출한다. 임의 채널 호출, 토큰 접근 수단은 없다. */
contextBridge.exposeInMainWorld('lab', {
  env: () => ipcRenderer.invoke(IPC.env),
  results: () => ipcRenderer.invoke(IPC.results),
  session: () => ipcRenderer.invoke(IPC.session),
  signIn: () => ipcRenderer.invoke(IPC.signIn),
  signOut: () => ipcRenderer.invoke(IPC.signOut),
  run: (kind: RunKind) => ipcRenderer.invoke(IPC.run, kind),
  selectModel: (slug: string) => ipcRenderer.invoke(IPC.selectModel, slug),
});

/** API Key 연결용 최소 API. 저장된 키를 읽어 오는 함수는 없다. */
contextBridge.exposeInMainWorld('apiLab', {
  env: () => ipcRenderer.invoke(API_IPC.env),
  saveKey: (vendor: ApiVendorId, key: string) => ipcRenderer.invoke(API_IPC.saveKey, vendor, key),
  deleteKey: (vendor: ApiVendorId) => ipcRenderer.invoke(API_IPC.deleteKey, vendor),
  listModels: (vendor: ApiVendorId) => ipcRenderer.invoke(API_IPC.listModels, vendor),
  selectModel: (vendor: ApiVendorId, model: string) => ipcRenderer.invoke(API_IPC.selectModel, vendor, model),
  run: (vendor: ApiVendorId, kind: ApiRunKind) => ipcRenderer.invoke(API_IPC.run, vendor, kind),
  results: (vendor: ApiVendorId) => ipcRenderer.invoke(API_IPC.results, vendor),
});

/** M1 에이전트. 자격증명 값을 다시 읽어 오는 함수는 없다. */
contextBridge.exposeInMainWorld('agentLab', {
  env: () => ipcRenderer.invoke(AGENT_IPC.env),
  saveCredentials: (userId: string, password: string) => ipcRenderer.invoke(AGENT_IPC.saveCredentials, userId, password),
  precheckCredentials: () => ipcRenderer.invoke(AGENT_IPC.precheckCredentials),
  startMock: (id: string) => ipcRenderer.invoke(AGENT_IPC.startMock, id),
  startLive: (request: string, goal: { kind: string; courseId?: string; courseTitle?: string }) => ipcRenderer.invoke(AGENT_IPC.startLive, request, goal),
  resumeRecovered: (taskId: string) => ipcRenderer.invoke(AGENT_IPC.resumeRecovered, taskId),
  pause: () => ipcRenderer.invoke(AGENT_IPC.pause),
  resume: () => ipcRenderer.invoke(AGENT_IPC.resume),
  stop: () => ipcRenderer.invoke(AGENT_IPC.stop),
  takeOver: () => ipcRenderer.invoke(AGENT_IPC.takeOver),
  release: () => ipcRenderer.invoke(AGENT_IPC.release),
  decide: (id: string, approved: boolean) => ipcRenderer.invoke(AGENT_IPC.decide, id, approved),
  status: () => ipcRenderer.invoke(AGENT_IPC.status),
  setLimits: (limits: Record<string, number>) => ipcRenderer.invoke(AGENT_IPC.setLimits, limits),
});
