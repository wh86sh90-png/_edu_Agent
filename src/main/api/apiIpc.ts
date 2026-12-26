import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { API_IPC, type ApiConnectionView, type ApiEnv, type ApiResultRow, type ApiRunKind, type ApiVendorId } from '../../shared/apiIpc';
import type { IpcOutcome } from '../../shared/ipc';
import { API_GATE_ENV, isApiVendorAllowed } from '../live/apiGate';
import { ApiKeyStore } from '../credentials/apiKeyStore';
import { describeProviderError } from '../core/errors';
import { ProviderHttpError } from '../core/errors';
import { redactString } from '../security/redactor';
import type { SafeLogger } from '../security/logger';
import type { SecureStore } from '../security/secureStore';
import type { ApiConnection } from './connections';

const VENDORS: readonly ApiVendorId[] = ['openai', 'anthropic', 'gemini'];
const KINDS: readonly ApiRunKind[] = ['text', 'stream', 'image', 'tools'];

function vendorOf(v: unknown): ApiVendorId {
  if (typeof v !== 'string' || !VENDORS.includes(v as ApiVendorId)) throw new Error('알 수 없는 공급사');
  return v as ApiVendorId;
}

/** 연결별 결과 파일. 구독 결과 파일(results/chatgpt.local.json)과 분리한다. */
export class ApiResultStore {
  constructor(private readonly dir: string) {}

  private file(vendor: ApiVendorId): string {
    return join(this.dir, `api-${vendor}.local.json`);
  }

  async all(vendor: ApiVendorId): Promise<ApiResultRow[]> {
    try {
      return JSON.parse(await readFile(this.file(vendor), 'utf8')) as ApiResultRow[];
    } catch {
      return [];
    }
  }

  async add(row: ApiResultRow): Promise<void> {
    const rows = [...(await this.all(row.vendor)), row].slice(-50);
    await mkdir(dirname(this.file(row.vendor)), { recursive: true });
    const tmp = `${this.file(row.vendor)}.tmp`;
    await writeFile(tmp, JSON.stringify(rows, null, 2), { mode: 0o600 });
    await rename(tmp, this.file(row.vendor));
  }
}

export interface ApiIpcDeps {
  connections: ApiConnection[];
  keys: ApiKeyStore;
  keyStore: SecureStore;
  results: ApiResultStore;
  log: SafeLogger;
  isAllowedSender: (e: IpcMainInvokeEvent) => boolean;
  evidence: 'MOCK' | 'LIVE';
}

export function registerApiIpc(d: ApiIpcDeps): void {
  const conn = (v: unknown): ApiConnection => {
    const id = vendorOf(v);
    const c = d.connections.find((x) => x.info.id === id);
    if (!c) throw new Error('등록되지 않은 연결');
    return c;
  };

  const wrap = async <T>(fn: () => Promise<T>): Promise<IpcOutcome<T>> => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      const msg = e instanceof ProviderHttpError ? describeProviderError(e.normalized) : redactString(e instanceof Error ? e.message : '알 수 없는 오류');
      d.log.warn('API 작업 실패', { message: msg });
      return { ok: false, error: msg };
    }
  };

  const guard = <A extends unknown[], R>(fn: (e: IpcMainInvokeEvent, ...a: A) => Promise<R>) =>
    async (e: IpcMainInvokeEvent, ...a: A): Promise<R> => {
      if (!d.isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
      return fn(e, ...a);
    };

  const requireGate = (id: ApiVendorId) => {
    if (!isApiVendorAllowed(id)) throw new Error(`공식 API 호출이 잠겨 있습니다(${id}). 비용 승인과 게이트 설정(${API_GATE_ENV}) 전에는 모의 테스트만 허용됩니다.`);
  };

  const view = async (c: ApiConnection): Promise<ApiConnectionView> => ({
    ...c.info,
    gateOpen: isApiVendorAllowed(c.info.id),
    key: await d.keys.status(c.info.id).catch(() => ({ saved: false })),
    models: c.lab.modelState(),
    budget: await c.budget.status(),
  });

  ipcMain.handle(
    API_IPC.env,
    guard(async (): Promise<ApiEnv> => ({ gateEnv: API_GATE_ENV, connections: await Promise.all(d.connections.map(view)) })),
  );

  // 키는 화면에서 main 으로 한 번만 들어온다. 키를 돌려주는 채널은 없다.
  ipcMain.handle(
    API_IPC.saveKey,
    guard((_e, vendor: unknown, key: unknown) =>
      wrap(async () => {
        const id = vendorOf(vendor);
        await d.keyStore.assertAvailable();
        const st = await d.keys.save(id, key);
        d.log.info('API Key 저장', { vendor: id });
        return st;
      }),
    ),
  );

  ipcMain.handle(
    API_IPC.deleteKey,
    guard((_e, vendor: unknown) =>
      wrap(async () => {
        const id = vendorOf(vendor);
        await d.keys.delete(id);
        d.log.info('API Key 삭제', { vendor: id });
        return d.keys.status(id);
      }),
    ),
  );

  ipcMain.handle(
    API_IPC.listModels,
    guard((_e, vendor: unknown) =>
      wrap(async () => {
        const c = conn(vendor);
        requireGate(c.info.id);
        const ids = await c.lab.listModels();
        await d.results.add({ vendor: c.info.id, kind: 'models', ok: ids.length > 0, evidence: d.evidence, summary: `모델 ${ids.length}개`, requests: 0, model: null, at: new Date().toISOString() });
        return c.lab.modelState();
      }),
    ),
  );

  ipcMain.handle(
    API_IPC.selectModel,
    guard((_e, vendor: unknown, model: unknown) =>
      wrap(async () => {
        const c = conn(vendor);
        c.lab.selectModel(model);
        return c.lab.modelState();
      }),
    ),
  );

  ipcMain.handle(
    API_IPC.run,
    guard((_e, vendor: unknown, kind: unknown) =>
      wrap(async () => {
        const c = conn(vendor);
        requireGate(c.info.id);
        if (typeof kind !== 'string' || !KINDS.includes(kind as ApiRunKind)) throw new Error('알 수 없는 실행 종류');
        const model = c.lab.modelState().selected;
        const r = await c.lab.run(kind as ApiRunKind);
        const usage = r.usage ? ` · 입력 ${r.usage.inputTokens} / 출력 ${r.usage.outputTokens} 토큰` : '';
        const row: ApiResultRow = {
          vendor: c.info.id,
          kind: r.kind,
          ok: r.ok,
          evidence: d.evidence,
          summary: `${redactString(r.summary).slice(0, 300)} (요청 ${r.requests}회${usage})`,
          requests: r.requests,
          model,
          at: new Date().toISOString(),
        };
        await d.results.add(row);
        return row;
      }),
    ),
  );

  ipcMain.handle(API_IPC.results, guard((_e, vendor: unknown) => d.results.all(vendorOf(vendor))));
}
