import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type RunKind } from '../shared/ipc';
import { API_IPC, type ApiRunKind, type ApiVendorId } from '../shared/apiIpc';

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
