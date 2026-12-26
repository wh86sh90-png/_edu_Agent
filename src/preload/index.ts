import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type RunKind } from '../shared/ipc';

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
