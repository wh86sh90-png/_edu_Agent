import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { LAB_ITEMS } from '../../shared/items';
import type { ResultRow } from '../../shared/ipc';
import type { Evidence, Status } from '../../shared/types';
import { isLiveAllowed } from '../live/gate';

export class ResultPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResultPolicyError';
  }
}

/**
 * 항목별 결과 저장소. 증거 등급을 분리해 기록하며,
 * - LIVE/MANUAL 이외의 증거로는 PASS/FAIL 이 아니라 MOCK 표기로만 남는다(UI 가 증거를 함께 표시).
 * - 라이브 게이트가 닫혀 있으면 LIVE 증거 기록을 거부한다.
 * 사용자 이메일/토큰/프롬프트 본문은 note 에 넣지 않는다(호출자가 요약만 전달).
 */
export class ResultStore {
  private rows = new Map<number, ResultRow>();

  constructor(
    private readonly file: string,
    private readonly liveAllowed: () => boolean = () => isLiveAllowed(),
  ) {}

  async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as ResultRow[];
      for (const r of parsed) this.rows.set(r.itemId, r);
    } catch {
      // 최초 실행
    }
  }

  async record(itemId: number, status: Status, evidence: Evidence, note: string): Promise<ResultRow> {
    if (!LAB_ITEMS.some((i) => i.id === itemId)) throw new ResultPolicyError(`알 수 없는 항목: ${itemId}`);
    if (evidence === 'LIVE' && !this.liveAllowed()) {
      throw new ResultPolicyError('라이브 게이트가 닫힌 상태에서는 LIVE 증거를 기록할 수 없다');
    }
    if (evidence === 'DOC' && (status === 'PASS' || status === 'FAIL')) {
      throw new ResultPolicyError('공식 문서 확인(DOC)만으로 PASS/FAIL 을 기록할 수 없다');
    }
    const row: ResultRow = { itemId, status, evidence, note, at: new Date().toISOString() };
    this.rows.set(itemId, row);
    await this.persist();
    return row;
  }

  get(itemId: number): ResultRow | undefined {
    return this.rows.get(itemId);
  }

  all(): ResultRow[] {
    return LAB_ITEMS.map(
      (i) => this.rows.get(i.id) ?? { itemId: i.id, status: 'NOT_TESTED' as const, evidence: 'DOC' as const, note: '미실행', at: '' },
    );
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify([...this.rows.values()], null, 2), { mode: 0o600 });
    await rename(tmp, this.file);
  }
}
