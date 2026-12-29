import { join } from 'node:path';
import { MockLmsAdapter } from './adapters';
import { createM2Budget, isM2LiveAllowed, M2_BUDGET_FILE, M2_BUDGET_LIMITS } from './budget';
import { JsonEducationRepository } from './jsonRepository';
import { seedEducation } from './seed';
import { EducationService } from './service';

export class M2Runtime {
  readonly service: EducationService;
  readonly danjae: MockLmsAdapter;
  readonly other: MockLmsAdapter;
  private readonly budget;

  constructor(userData: string) {
    this.danjae = new MockLmsAdapter('baeumnuri-mock', [
      { externalCourseId: 'DJ-PRIV-01', educationYear: 2026, title: '개인정보 보호 연수', hours: 2 },
    ]);
    this.other = new MockLmsAdapter('generic-mock', [
      { externalCourseId: 'OT-PRIV-01', educationYear: 2026, title: '개인정보 보호 공통과정', hours: 2 },
    ]);
    const repo = new JsonEducationRepository(join(userData, 'm2', 'education.json'), () => seedEducation());
    this.service = new EducationService(repo, new Map([
      [this.danjae.adapterId, this.danjae],
      [this.other.adapterId, this.other],
    ]));
    this.budget = createM2Budget(join(userData, 'lab', M2_BUDGET_FILE));
  }

  async env(): Promise<{
    liveAllowed: boolean;
    budget: { requests: number; maxRequests: number; costUsd: number; maxCostUsd: number; readable: boolean };
  }> {
    const status = await this.budget.status();
    return {
      liveAllowed: isM2LiveAllowed(),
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
