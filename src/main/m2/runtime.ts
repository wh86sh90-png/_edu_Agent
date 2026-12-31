import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MockLmsAdapter } from './adapters';
import type { ApiBudget } from '../net/apiBudget';
import { createM2Budget, isM2PaidCallAllowed, M2_BUDGET_FILE, M2_BUDGET_LIMITS } from './budget';
import { JsonEducationRepository } from './jsonRepository';
import { seedEducation } from './seed';
import { EducationService } from './service';

interface StoredMockRow {
  userId: string;
  externalCourseId: string;
  educationYear: number;
  applicationStatus: 'not_applied' | 'pending' | 'applied';
  progressPercent: number | null;
  completionStatus: 'not_completed' | 'completed';
  completedAt: string | null;
}

export class M2Runtime {
  readonly service: EducationService;
  readonly danjae: MockLmsAdapter;
  readonly other: MockLmsAdapter;
  readonly apiBudget: ApiBudget;
  private readonly mockFile: string;

  constructor(userData: string, budgetFile?: string, maxRunRequests: number | null = null) {
    this.mockFile = join(userData, 'm2', 'mock-lms.json');
    const persist = () => this.saveMockState();
    this.danjae = new MockLmsAdapter('baeumnuri-mock', [
      { externalCourseId: 'DJ-PRIV-01', educationYear: 2026, title: '개인정보 보호 연수', hours: 2 },
    ], persist);
    this.other = new MockLmsAdapter('generic-mock', [
      { externalCourseId: 'OT-PRIV-01', educationYear: 2026, title: '개인정보 보호 공통과정', hours: 2 },
    ], persist);
    this.loadMockState();
    const repo = new JsonEducationRepository(join(userData, 'm2', 'education.json'), () => seedEducation());
    this.service = new EducationService(repo, new Map([
      [this.danjae.adapterId, this.danjae],
      [this.other.adapterId, this.other],
    ]));
    this.apiBudget = createM2Budget(budgetFile ?? join(userData, 'lab', M2_BUDGET_FILE), maxRunRequests);
  }

  private loadMockState(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.mockFile, 'utf8')) as Record<string, StoredMockRow[]>;
      if (Array.isArray(parsed['baeumnuri-mock'])) this.danjae.importState(parsed['baeumnuri-mock']);
      if (Array.isArray(parsed['generic-mock'])) this.other.importState(parsed['generic-mock']);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('모의 기관 상태를 읽지 못했습니다. 기존 파일은 변경하지 않았습니다.');
      }
    }
  }

  private saveMockState(): void {
    mkdirSync(dirname(this.mockFile), { recursive: true });
    const tmp = `${this.mockFile}.tmp`;
    writeFileSync(tmp, JSON.stringify({
      'baeumnuri-mock': this.danjae.exportState(),
      'generic-mock': this.other.exportState(),
    }, null, 2));
    renameSync(tmp, this.mockFile);
  }

  async env(): Promise<{
    liveAllowed: boolean;
    browserMockLogin: boolean;
    budget: { requests: number; maxRequests: number; costUsd: number; maxCostUsd: number; readable: boolean };
  }> {
    const status = await this.apiBudget.status();
    return {
      liveAllowed: isM2PaidCallAllowed(),
      browserMockLogin: process.env.AI_LAB_M2_MOCK_BROWSER_LOGIN === '1',
      budget: {
        requests: status.requests,
        maxRequests: M2_BUDGET_LIMITS.maxRequests,
        costUsd: status.costUsd,
        maxCostUsd: M2_BUDGET_LIMITS.maxCostUsd,
        readable: status.readable,
      },
    };
  }
}
