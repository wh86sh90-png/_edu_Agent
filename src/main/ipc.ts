import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC, type IpcOutcome, type LabEnv, type ResultRow, type RunKind, type RunOutput } from '../shared/ipc';
import { LIVE_CONSENT_ENV, isLiveAllowed } from './live/gate';
import type { LabRunner } from './lab/runner';
import type { ResultStore } from './lab/results';
import type { InferenceBudget } from './net/inferenceBudget';
import type { OpenAIChatGPTProvider } from './providers/openai-chatgpt/adapter';
import type { SecureStore } from './security/secureStore';
import type { SafeLogger } from './security/logger';
import type { SessionSummary } from '../shared/types';
import { describeProviderError } from './providers/openai-chatgpt/errors';

export interface IpcDeps {
  provider: OpenAIChatGPTProvider;
  runner: LabRunner;
  results: ResultStore;
  store: SecureStore;
  budget: InferenceBudget;
  log: SafeLogger;
  platform: string;
  secureBackend: () => string;
  isAllowedSender: (e: IpcMainInvokeEvent) => boolean;
}

const RUN_KINDS: readonly RunKind[] = ['models', 'text', 'stream', 'image', 'tools', 'tools_b', 'persistence', 'usage'];

/** renderer 로 나가는 값은 정규화된 요약뿐이다. 토큰/원문 이메일/예외 스택은 전달하지 않는다. */
async function wrap<T>(d: IpcDeps, fn: () => Promise<T>): Promise<IpcOutcome<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const n = d.provider.normalizeError(e);
    d.log.warn('IPC 작업 실패', { code: n.code, recovery: n.recovery });
    return { ok: false, error: describeProviderError(n), recovery: n.recovery };
  }
}

function requireLive(): void {
  if (!isLiveAllowed()) {
    throw new Error(
      `실제 계정 연동이 잠겨 있습니다. 기관용 적격성 확인과 사용자 동의 전에는 모의 테스트(npm test)만 허용됩니다. (${LIVE_CONSENT_ENV})`,
    );
  }
}

export function registerIpc(d: IpcDeps): void {
  const guard = <A extends unknown[], R>(fn: (e: IpcMainInvokeEvent, ...a: A) => Promise<R>) =>
    async (e: IpcMainInvokeEvent, ...a: A): Promise<R> => {
      if (!d.isAllowedSender(e)) throw new Error('허용되지 않은 호출자');
      return fn(e, ...a);
    };

  ipcMain.handle(
    IPC.env,
    guard(async (): Promise<LabEnv> => {
      let available = false;
      try {
        await d.store.assertAvailable();
        available = true;
      } catch {
        available = false;
      }
      const b = await d.budget.status();
      return {
        inference: {
          readable: b.readable,
          used: b.used,
          limit: b.limit,
          remaining: b.remaining,
          extended: b.extended,
          ...(b.error ? { error: b.error } : {}),
        },
        tools: {
          variantARejected: b.rejectedToolVariants.includes('namespace'),
          variantBRejected: b.rejectedToolVariants.includes('additional_tools'),
          variantBAvailable: b.rejectedToolVariants.includes('namespace') && !b.rejectedToolVariants.includes('additional_tools'),
        },
        models: d.runner.getModelState(),
        platform: d.platform,
        liveAllowed: isLiveAllowed(),
        liveGateEnv: LIVE_CONSENT_ENV,
        secureStorage: { available, backend: d.secureBackend() },
      };
    }),
  );
  ipcMain.handle(IPC.results, guard(async (): Promise<ResultRow[]> => d.results.all()));
  ipcMain.handle(IPC.session, guard(() => wrap(d, (): Promise<SessionSummary> => d.provider.getSession())));
  ipcMain.handle(
    IPC.signIn,
    guard(() =>
      wrap(d, async () => {
        requireLive();
        await d.store.assertAvailable();
        const row = await d.runner.signIn();
        return { summary: row.note, row } satisfies RunOutput;
      }),
    ),
  );
  ipcMain.handle(
    IPC.signOut,
    guard(() =>
      wrap(d, async () => {
        const row = await d.runner.signOut();
        return { summary: row.note, row } satisfies RunOutput;
      }),
    ),
  );
  ipcMain.handle(
    IPC.run,
    guard((_e, kind: unknown) =>
      wrap(d, async () => {
        if (typeof kind !== 'string' || !RUN_KINDS.includes(kind as RunKind)) throw new Error('알 수 없는 실행 종류');
        if (kind !== 'usage') requireLive();
        return d.runner.run(kind as RunKind);
      }),
    ),
  );
  ipcMain.handle(
    IPC.selectModel,
    guard((_e, slug: unknown) => wrap(d, () => Promise.resolve(d.runner.selectModel(slug)))),
  );
}
