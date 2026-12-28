export const M1_MAX_REQUESTS: number;
export const M1_MAX_COST_USD: number;
export const LIVE_API_GATE: string;
export const LIVE_M1_GATE: string;

export interface ScenarioPlan {
  id: string;
  title: string;
  request: string;
  goalKind: string;
  courseId: string;
  courseTitle: string;
  approveEnroll: boolean;
}

export const SCENARIO_PLAN: Record<string, ScenarioPlan>;

export interface BudgetSnapshot {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  missing: boolean;
}

export interface LmsEnrollment {
  userId: string;
  courseId: string;
  progress?: number;
  completed?: boolean;
}

export interface LmsSeed {
  users: Array<{ id: string; name: string; password: string }>;
  courses: Array<{ id: string; title: string; closed: boolean }>;
  enrollments: LmsEnrollment[];
  flags: Record<string, unknown>;
}

export function parseArgs(argv: string[]): { live: boolean; scenario: string; userData: string };
export function scenarioIds(scenario: string): string[];
export function assertLiveScenario(live: boolean, scenario: string, env?: NodeJS.ProcessEnv): void;
export function assertLiveAllowed(input: { live: boolean; platform: string; env: NodeJS.ProcessEnv }): void;
export function readBudgetSnapshot(raw: string | null): BudgetSnapshot;
export function parseBudgetFile(raw: string): BudgetSnapshot;
export function assertLiveBudgetPresent(raw: string | null): BudgetSnapshot;
export function lockPidFromTarget(target: string): number | null;
export function assertBudgetWithinCap(budget: { requests: number; costUsd: number }): void;
export function seedLmsData(): LmsSeed;
export function enrollment(data: { enrollments?: LmsEnrollment[] }, courseId: string): LmsEnrollment | null;
export function assertInitialState(scenarioId: string, data: LmsSeed): void;
export function approvalAction(scenarioId: string, banner: string, mode: string): 'none' | 'approve' | 'reject';
export function assertScenarioResult(
  scenarioId: string,
  result: {
    mode?: string;
    status?: string;
    verdict?: string;
    note?: string;
    lms: LmsSeed;
    pdfCourseIds?: Array<string | null>;
    enrollApproved?: boolean;
    events?: string[];
    control?: {
      taken: boolean;
      unchanged: boolean;
      released: boolean;
      originalApprovalId?: string;
      newApprovalId?: string | null;
      staleApprovalBlocked?: boolean;
      unchangedBeforeDecision?: boolean;
      rejected?: boolean;
      unchangedAfterRejection?: boolean;
    };
    modelFinalResponse?: string;
    termination?: { code: string; reason: string };
    pdfFileVerified?: boolean;
  },
): void;
export function openaiConnection(apiEnv: unknown): { id?: string; key?: { saved?: boolean; savedAt?: string } } | null;
export function assertOpenAiKeySaved(apiEnv: unknown): { saved: true; savedAt: string };
export function assertBothGatesClosed(snap: { m1LiveAllowed?: boolean | null; apiGateOpen?: boolean | null } | null): {
  liveModelGateClosed: true;
  apiGateClosed: true;
};
export function assertUsageDelta(
  mode: string,
  before: { requests: number; inputTokens?: number; outputTokens?: number },
  after: { requests: number; costUsd: number; inputTokens?: number; outputTokens?: number },
): void;
export function redactReport<T>(value: T, secrets?: string[]): T;
export function persistedTaskDetails(
  tasks: unknown,
  events: unknown,
  previousTaskIds: string[],
): { task: Record<string, unknown>; events: Array<Record<string, unknown>> } | null;
export function scenarioDetails(scenarioId: string, details: Record<string, unknown>, snapshot: Record<string, unknown> | null, lms: unknown): Record<string, unknown>;
export const LIVE_SCENARIO_GATE: string;
export const LIVE_RUN_LIMITS: Record<string, number>;
export function assertRemainingLiveBudget(scenario: string, budget: { requests: number; costUsd: number }): void;
export function recognizesClosedCourse(response: unknown): boolean;
export function assertDLiveStartBudget(raw: string | null): void;

export interface VerificationStep {
  id: string;
  label: string;
  status: 'PASS' | 'FAIL' | 'NOT_RUN';
  detail: string;
}
export function dVerificationSteps(details: Record<string, unknown>, error?: string): VerificationStep[];
export function dFailureClassification(details: Record<string, unknown>, error?: string): { code: string; reason: string };
