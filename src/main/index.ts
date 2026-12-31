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
import { createApiConnections } from './api/connections';
import { ApiResultStore, registerApiIpc } from './api/apiIpc';
import { ApiKeyStore } from './credentials/apiKeyStore';
import { isApiVendorAllowed } from './live/apiGate';
import { ApiBudget } from './net/apiBudget';
import { createApiFetch } from './net/apiFetch';
import { OpenAiApiClient, OPENAI_API_HOST, classifyOpenAiApi } from './api/openaiApiClient';
import { worstCaseForBody } from './api/requestCost';
import { isM1LiveAllowed } from './agent/runtime';
import { SafeLogger } from './security/logger';
import { SecureStore } from './security/secureStore';
import { registerAgentIpc } from './agent/agentIpc';
import { AgentRuntime } from './agent/runtime';
import { registerM2AgentIpc } from './m2/agent/ipc';
import { createM2LiveBinding } from './m2/agent/live';
import { M2EducationAgentRuntime } from './m2/agent/runtime';
import { registerM2BrowserIpc } from './m2/browser/appIpc';
import { M2AppBrowserRuntime } from './m2/browser/appRuntime';
import { registerM2Ipc } from './m2/ipc';
import { isFirstLiveScenario, M2_SCENARIO_PLAN } from './m2/livePlan';
import { M2Runtime } from './m2/runtime';

const processStartedAt = Date.now();
const log = new SafeLogger('main');

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'";

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 900,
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
  return win;
}

async function loadWindow(win: BrowserWindow): Promise<void> {
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) await win.loadURL(devUrl);
  else await win.loadFile(join(__dirname, '../renderer/index.html'));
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
  const apiCredentialDir = process.env.AI_LAB_API_CREDENTIALS_FROM || join(userData, 'api-credentials');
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
    session: provider,
    inference: provider,
    results,
    evidence: 'LIVE',
    processStartedAt,
    budget,
    ...(process.env.AI_LAB_MODEL ? { preferredModel: process.env.AI_LAB_MODEL } : {}),
  });

  // 공식 API Key 연결: 구독 연결과 저장소·게이트·카운터·결과 파일을 모두 분리한다.
  const apiKeyStore = new SecureStore(apiCredentialDir, encryptor);
  const apiKeys = new ApiKeyStore(apiKeyStore);
  const apiConnections = createApiConnections({ userData, keys: apiKeys, isOpen: (v) => isApiVendorAllowed(v) });

  const lmsStore = new SecureStore(join(userData, 'lms-credentials'), encryptor);
  // M1 실제 모델 경로. M0 연결 예산(8회)과 파일을 분리한다. 승인 전에는 client() 가 호출되지 않는다.
  const runLimit = process.env.AI_LAB_M1_RUN_LIMIT;
  const m1Budget = new ApiBudget(
    join(userData, 'lab', 'api-budget.m1-openai.json'),
    { maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 },
    runLimit === undefined ? null : /^\d+$/.test(runLimit) ? Number(runLimit) : 0,
  );
  const agentRuntime = new AgentRuntime(userData, lmsStore, {
    allowed: () => isM1LiveAllowed() && isApiVendorAllowed('openai'),
    model: 'gpt-6-luna',
    client: () => {
      const fetch = createApiFetch({
        budget: m1Budget,
        isOpen: () => isM1LiveAllowed() && isApiVendorAllowed('openai'),
        worstCaseMicroUsd: (b) => worstCaseForBody(b),
        vendor: 'openai',
        allowedRemoteHosts: [OPENAI_API_HOST],
        classify: classifyOpenAiApi,
      });
      return new OpenAiApiClient({ fetch, budget: m1Budget, loadKey: () => apiKeys.load('openai') });
    },
    budget: async () => {
      const s = await m1Budget.status();
      return { requests: s.requests, maxRequests: s.maxRequests, inputTokens: s.inputTokens, outputTokens: s.outputTokens, costUsd: s.costUsd, maxCostUsd: s.maxCostUsd, readable: s.readable };
    },
  });
  await agentRuntime.start();
  app.on('before-quit', () => {
    void agentRuntime.stop();
  });

  // 화면이 로드되기 전에 IPC 를 등록한다. 로드 후에 등록하면 첫 env 조회가 실패할 수 있다.
  const win = createWindow();
  registerAgentIpc(agentRuntime, (e) => e.sender === win.webContents);
  const m2Scenario = process.env.AI_LAB_M2_LIVE_SCENARIO ?? '';
  const m2Plan = isFirstLiveScenario(m2Scenario) ? M2_SCENARIO_PLAN[m2Scenario] : null;
  const m2Runtime = new M2Runtime(userData, process.env.AI_LAB_M2_BUDGET_PATH, m2Plan?.maxModelCalls ?? null);
  const m2Browser = new M2AppBrowserRuntime(m2Runtime.service, userData, {
    headless: process.env.AI_LAB_M2_BROWSER_HEADLESS === '1',
    allowMockPasswordEntry: process.env.AI_LAB_M2_MOCK_BROWSER_LOGIN === '1',
  });
  const testHarness = process.env.AI_LAB_M2_TEST_HARNESS === '1';
  const testBase = process.env.AI_LAB_M2_TEST_OPENAI_BASE ?? '';
  const testOpenAiBase = testHarness && /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(testBase) ? testBase : undefined;
  const m2Agent = new M2EducationAgentRuntime(
    m2Runtime.service,
    m2Browser,
    createM2LiveBinding({
      budget: m2Runtime.apiBudget,
      loadKey: () => (testOpenAiBase ? Promise.resolve('mock-key-000000000000000000') : apiKeys.load('openai')),
      ...(testOpenAiBase ? { baseUrl: testOpenAiBase, platform: 'darwin' } : {}),
    }),
    m2Plan ? { maxModelCalls: m2Plan.maxModelCalls, maxToolCalls: m2Plan.maxToolCalls } : undefined,
    testOpenAiBase ? { platform: 'darwin', env: process.env } : undefined,
  );
  registerM2Ipc(m2Runtime, (e) => e.sender === win.webContents, async (id) => {
    m2Agent.clear(id);
    await m2Browser.closeFor(id);
  });
  registerM2BrowserIpc(m2Browser, (e) => e.sender === win.webContents, (id) => {
    m2Agent.clear(id);
  });
  registerM2AgentIpc(m2Agent, (e) => e.sender === win.webContents);
  app.on('before-quit', () => {
    void m2Browser.stopAll();
  });
  registerApiIpc({
    connections: apiConnections,
    keys: apiKeys,
    keyStore: apiKeyStore,
    results: new ApiResultStore(join(userData, 'results')),
    log: log.child('api'),
    isAllowedSender: (e) => e.sender === win.webContents,
    evidence: 'LIVE',
  });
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
  await loadWindow(win);
}

main().catch((e: unknown) => {
  log.error('앱 시작 실패', e);
  app.exit(1);
});
