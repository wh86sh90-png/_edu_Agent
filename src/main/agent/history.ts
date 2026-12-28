import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** 작업 상태. 재시작 후 RUNNING 계열은 RECOVERING 으로 바뀌고 자동 재개하지 않는다. */
export type TaskStatus =
  | 'RUNNING'
  | 'WAITING_APPROVAL'
  | 'PAUSED'
  | 'USER_CONTROL'
  | 'RECOVERING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'STOPPED'
  | 'BUDGET_EXHAUSTED';

export interface TaskRecord {
  id: string;
  request: string;
  goal: TaskGoal;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  modelCalls: number;
  toolCalls: number;
  /** 성공 판정 근거(LMS 에서 앱이 직접 확인한 사실). 모델의 최종 응답은 근거가 아니다. */
  verdict?: { ok: boolean; evidence: string };
  note?: string;
  /** 수강 신청 작업에서 모델이 남긴 최종 응답. LMS 업무 성공 판정과 분리한다. */
  modelFinalResponse?: string;
  /** 목표 미달성 또는 비정상 종료의 진단 기록. */
  termination?: { code: string; reason: string };
  /** 수강 신청 승인 요청의 진행 상태. 종료 원인 진단에만 사용한다. */
  enrollmentApproval?: { count: number; last: 'pending' | 'approved' | 'rejected' | 'invalidated' | 'interrupted' };
  /** 모델에 전달한 대상 과정의 수강 신청 버튼 정보. */
  enrollmentObservations?: Array<{ tool: string; courseId: string; buttonRefs: string[]; elementCount: number }>;
  /** 모의 시나리오 ID. 복구 재개 시 같은 모의 모델을 다시 붙일 때만 쓴다. */
  scenarioId?: string;
}

/** 업무 목표. 성공 판정은 이 목표를 LMS 에서 객관적으로 확인해 내린다. */
export type TaskGoal =
  | { kind: 'enroll'; courseId: string; courseTitle: string }
  | { kind: 'progress'; courseId: string; courseTitle: string }
  | { kind: 'certificate'; courseId: string; courseTitle: string }
  | { kind: 'none' };

export interface HistoryEvent {
  at: string;
  taskId: string;
  type: 'status' | 'tool' | 'approval' | 'model' | 'verify' | 'note';
  summary: string;
}

/**
 * 작업 상태와 실행 이력 저장소. 기록하지 않는 것: API Key, 비밀번호, 쿠키, 페이지 원문 전체.
 * 도구 인자는 요약만 남긴다.
 */
export class HistoryStore {
  private tasks = new Map<string, TaskRecord>();
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly dir: string) {}

  private get tasksFile(): string {
    return join(this.dir, 'tasks.json');
  }
  private get eventsFile(): string {
    return join(this.dir, 'history.jsonl');
  }

  async load(): Promise<void> {
    try {
      const arr = JSON.parse(await readFile(this.tasksFile, 'utf8')) as TaskRecord[];
      for (const t of arr) this.tasks.set(t.id, t);
    } catch {
      // 최초 실행
    }
    // 비정상 종료: 진행 중이던 작업은 복구 대기로 바꾸고 자동 재개하지 않는다.
    let changed = false;
    for (const t of this.tasks.values()) {
      if (t.status === 'RUNNING' || t.status === 'WAITING_APPROVAL' || t.status === 'PAUSED' || t.status === 'USER_CONTROL') {
        t.status = 'RECOVERING';
        t.note = '앱이 비정상 종료되어 복구 대기 중입니다. 재개하면 LMS 상태를 다시 확인합니다.';
        t.updatedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) await this.persist();
  }

  all(): TaskRecord[] {
    return [...this.tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id);
  }

  async put(t: TaskRecord): Promise<void> {
    t.updatedAt = new Date().toISOString();
    this.tasks.set(t.id, t);
    await this.persist();
  }

  async event(e: Omit<HistoryEvent, 'at'>): Promise<void> {
    const run = this.chain.then(async () => {
      await mkdir(dirname(this.eventsFile), { recursive: true });
      await appendFile(this.eventsFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`, { mode: 0o600 });
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** 진행 중인 저장이 끝날 때까지 기다린다. 시험 정리와 종료 직전에 쓴다. */
  async flush(): Promise<void> {
    await this.chain;
  }

  async events(taskId: string): Promise<HistoryEvent[]> {
    try {
      const raw = await readFile(this.eventsFile, 'utf8');
      return raw
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as HistoryEvent)
        .filter((e) => e.taskId === taskId);
    } catch {
      return [];
    }
  }

  private persist(): Promise<void> {
    const run = this.chain.then(async () => {
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.tasksFile}.tmp`;
      await writeFile(tmp, JSON.stringify([...this.tasks.values()], null, 2), { mode: 0o600 });
      await rename(tmp, this.tasksFile);
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
