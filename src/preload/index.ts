import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type RunKind } from '../shared/ipc';
import { API_IPC, type ApiRunKind, type ApiVendorId } from '../shared/apiIpc';
import { AGENT_IPC } from '../shared/agentIpc';
import { M2_AGENT_IPC } from '../shared/m2AgentIpc';
import { M2_BROWSER_IPC } from '../shared/m2BrowserIpc';
import { M2_IPC } from '../shared/m2Ipc';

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

contextBridge.exposeInMainWorld('m2Lab', {
  env: () => ipcRenderer.invoke(M2_IPC.env),
  login: (loginId: string, password: string) => ipcRenderer.invoke(M2_IPC.login, loginId, password),
  logout: () => ipcRenderer.invoke(M2_IPC.logout),
  session: () => ipcRenderer.invoke(M2_IPC.session),
  admin: (sessionId: string) => ipcRenderer.invoke(M2_IPC.admin, sessionId),
  saveTopic: (sessionId: string, input: unknown) => ipcRenderer.invoke(M2_IPC.saveTopic, sessionId, input),
  registerCourse: (sessionId: string, input: unknown) => ipcRenderer.invoke(M2_IPC.registerCourse, sessionId, input),
  recognize: (sessionId: string, topicId: string, courseId: string) => ipcRenderer.invoke(M2_IPC.recognize, sessionId, topicId, courseId),
  capability: (sessionId: string, institutionId: string, feature: string, allowed: boolean) =>
    ipcRenderer.invoke(M2_IPC.capability, sessionId, institutionId, feature, allowed),
  myTopics: (sessionId: string) => ipcRenderer.invoke(M2_IPC.myTopics, sessionId),
  mockApply: (sessionId: string, assignmentId: string, courseId: string) => ipcRenderer.invoke(M2_IPC.mockApply, sessionId, assignmentId, courseId),
  sync: (sessionId: string, assignmentId: string, courseId: string) => ipcRenderer.invoke(M2_IPC.sync, sessionId, assignmentId, courseId),
  certificate: (sessionId: string, assignmentId: string, action: string, reason?: string) =>
    ipcRenderer.invoke(M2_IPC.certificate, sessionId, assignmentId, action, reason),
  learningSupport: (sessionId: string) => ipcRenderer.invoke(M2_IPC.learningSupport, sessionId),
  setLearningSupport: (sessionId: string, enabled: boolean) => ipcRenderer.invoke(M2_IPC.setLearningSupport, sessionId, enabled),
  requestLearningSupport: (sessionId: string) => ipcRenderer.invoke(M2_IPC.requestLearningSupport, sessionId),
  orgSummary: (sessionId: string, educationYear: number) => ipcRenderer.invoke(M2_IPC.orgSummary, sessionId, educationYear),
  setMockState: (sessionId: string, input: unknown) => ipcRenderer.invoke(M2_IPC.setMockState, sessionId, input),
});

contextBridge.exposeInMainWorld('m2Browser', {
  institutions: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.institutions, sessionId),
  launch: (sessionId: string, institutionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.launch, sessionId, institutionId),
  status: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.status, sessionId),
  beginLogin: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.beginLogin, sessionId),
  confirmLogin: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.confirmLogin, sessionId),
  mockLogin: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.mockLogin, sessionId),
  search: (sessionId: string, query: string) => ipcRenderer.invoke(M2_BROWSER_IPC.search, sessionId, query),
  myRoom: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.myRoom, sessionId),
  pause: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.pause, sessionId),
  resume: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.resume, sessionId),
  stop: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.stop, sessionId),
  takeOver: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.takeOver, sessionId),
  release: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.release, sessionId),
  lookups: (sessionId: string) => ipcRenderer.invoke(M2_BROWSER_IPC.lookups, sessionId),
});

contextBridge.exposeInMainWorld('m2Agent', {
  ask: (sessionId: string, request: string) => ipcRenderer.invoke(M2_AGENT_IPC.ask, sessionId, request),
  status: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.status, sessionId),
  pause: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.pause, sessionId),
  resume: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.resume, sessionId),
  stop: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.stop, sessionId),
  takeOver: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.takeOver, sessionId),
  release: (sessionId: string) => ipcRenderer.invoke(M2_AGENT_IPC.release, sessionId),
});
