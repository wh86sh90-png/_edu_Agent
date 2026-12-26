import { app, BrowserWindow, session, shell } from 'electron';
import { join } from 'node:path';
import { registerIpc } from './ipc';
import { LabRunner } from './lab/runner';
import { ResultStore } from './lab/results';
import { createGuardedFetch } from './net/http';
import { InferenceBudget } from './net/inferenceBudget';
import { OpenAIChatGPTProvider } from './providers/openai-chatgpt/adapter';
import { OPENAI_REMOTE_HOSTS } from './providers/openai-chatgpt/config';
import { ElectronSafeStorageEncryptor } from './security/electronEncryptor';
import { SafeLogger } from './security/logger';
import { SecureStore } from './security/secureStore';

const processStartedAt = Date.now();
const log = new SafeLogger('main');

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'";

async function createWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1100,
    height: 820,
    title: 'AI Provider Test Lab (M0)',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) await win.loadURL(devUrl);
  else await win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

async function main(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  await app.whenReady();

  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } });
    });
  }
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  const userData = app.getPath('userData');
  const encryptor = new ElectronSafeStorageEncryptor();
  const store = new SecureStore(join(userData, 'credentials'), encryptor);
  const budget = new InferenceBudget(join(userData, 'lab', 'inference-budget.json'));
  const fetchFn = createGuardedFetch({ allowedRemoteHosts: OPENAI_REMOTE_HOSTS, inferenceBudget: budget });
  const provider = new OpenAIChatGPTProvider({
    store,
    hostIdFile: join(userData, 'chatgpt-host.json'),
    fetch: fetchFn,
    log: log.child('chatgpt'),
    openBrowser: (url) => shell.openExternal(url),
  });
  const results = new ResultStore(join(userData, 'results', 'chatgpt.local.json'));
  await results.load();
  const runner = new LabRunner({
    provider,
    results,
    evidence: 'LIVE',
    processStartedAt,
    budget,
    ...(process.env.AI_LAB_MODEL ? { preferredModel: process.env.AI_LAB_MODEL } : {}),
  });

  const win = await createWindow();
  registerIpc({
    provider,
    runner,
    results,
    store,
    budget,
    log,
    platform: process.platform,
    secureBackend: () => encryptor.backend(),
    isAllowedSender: (e) => e.sender === win.webContents,
  });
}

main().catch((e: unknown) => {
  log.error('앱 시작 실패', e);
  app.exit(1);
});
