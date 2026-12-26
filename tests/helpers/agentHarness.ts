import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentEngine, type AgentLimits } from '../../src/main/agent/engine';
import { LmsCredentialStore } from '../../src/main/agent/credentials';
import { HistoryStore } from '../../src/main/agent/history';
import { ScriptedModelClient, type ScriptStep } from '../../src/main/agent/scriptedModel';
import { BrowserEngine } from '../../src/main/browser/engine';
import { SecureStore } from '../../src/main/security/secureStore';
import { MockLms, ScenarioClient, newScenarioToken } from '../../src/mock-lms/server';
import { FakeEncryptor } from './harness';

export interface Harness {
  dir: string;
  lms: MockLms;
  sc: ScenarioClient;
  engine: BrowserEngine;
  history: HistoryStore;
  creds: LmsCredentialStore;
  agent: AgentEngine;
  model: ScriptedModelClient;
  close: () => Promise<void>;
}

export async function openHarness(steps: ScriptStep[], limits?: Partial<AgentLimits>): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'm1-'));
  const token = newScenarioToken();
  const lms = new MockLms({ dataFile: join(dir, 'lms.json'), scenarioToken: token });
  await lms.start();
  const sc = new ScenarioClient(lms.scenarioPort, token);
  const store = new SecureStore(join(dir, 'creds'), new FakeEncryptor());
  const creds = new LmsCredentialStore(store);
  await creds.save({ userId: 'EMP-0001', password: 'mock-lms-pass-0001' });
  const history = new HistoryStore(join(dir, 'history'));
  await history.load();
  const engine = new BrowserEngine({
    allowedOrigin: lms.origin,
    downloadDir: join(dir, 'downloads'),
    headless: true,
    actionTimeoutMs: 8_000,
  });
  const model = new ScriptedModelClient(steps);
  const agent = new AgentEngine({ client: model, model: 'scripted-mock', engine, credentials: creds, history, ...(limits ? { limits } : {}) });
  return {
    dir,
    lms,
    sc,
    engine,
    history,
    creds,
    agent,
    model,
    close: async () => {
      await agent.stop().catch(() => undefined);
      const until = Date.now() + 5_000;
      while (agent.isRunning() && Date.now() < until) await new Promise((r) => setTimeout(r, 30));
      await engine.close().catch(() => undefined);
      await lms.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export async function waitFor(pred: () => boolean, ms = 20_000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('대기 시간 초과');
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** 승인 요청이 오면 자동으로 승인하거나 거부한다. */
export function autoDecide(h: Harness, approve: boolean): () => void {
  let stop = false;
  void (async () => {
    while (!stop) {
      const p = h.agent.status().pendingApproval;
      if (p) h.agent.decide(p.id, approve);
      await new Promise((r) => setTimeout(r, 30));
    }
  })();
  return () => {
    stop = true;
  };
}

export async function waitDone(h: Harness): Promise<string> {
  await waitFor(() => {
    const s = h.agent.status().task?.status;
    return s === 'SUCCEEDED' || s === 'FAILED' || s === 'STOPPED' || s === 'BUDGET_EXHAUSTED';
  }, 40_000);
  return h.agent.status().task?.status ?? '';
}
