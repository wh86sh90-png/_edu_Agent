import type { ApplicationStatus, CompletionStatus, InfoSource, TrainingCourse } from '../../shared/m2Types';

export interface AdapterCourse {
  externalCourseId: string;
  educationYear: number;
  title: string;
  hours: number;
}

export interface AdapterEnrollment {
  applicationStatus: ApplicationStatus;
}

export interface AdapterProgress {
  /** null = 미확인, 0 = 확인된 0% */
  progressPercent: number | null;
}

export interface AdapterCompletion {
  completionStatus: CompletionStatus;
  completedAt: string | null;
}

export interface AdapterCertificate {
  available: boolean;
  fileName: string | null;
}

export interface LmsAdapter {
  readonly adapterId: string;
  readonly source: InfoSource;
  searchCourses(query: string): Promise<AdapterCourse[]>;
  getCourse(externalCourseId: string, educationYear: number): Promise<AdapterCourse | null>;
  getEnrollment(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterEnrollment>;
  apply(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterEnrollment>;
  getProgress(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterProgress>;
  getCompletion(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterCompletion>;
  getCertificate(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterCertificate>;
}

interface MockState {
  applicationStatus: ApplicationStatus;
  progressPercent: number | null;
  completionStatus: CompletionStatus;
  completedAt: string | null;
}

function key(userId: string, externalCourseId: string, educationYear: number): string {
  return `${userId}|${externalCourseId}|${educationYear}`;
}

/** 네트워크를 사용하지 않는 모의 어댑터. 실제 기관 주소로 요청하지 않는다. */
export class MockLmsAdapter implements LmsAdapter {
  readonly source: InfoSource = 'mock';
  private readonly state = new Map<string, MockState>();
  calls = 0;

  constructor(
    readonly adapterId: string,
    private readonly courses: AdapterCourse[],
  ) {}

  private touch(): void {
    this.calls += 1;
  }

  private row(userId: string, externalCourseId: string, educationYear: number): MockState {
    const k = key(userId, externalCourseId, educationYear);
    let row = this.state.get(k);
    if (!row) {
      row = { applicationStatus: 'not_applied', progressPercent: null, completionStatus: 'not_completed', completedAt: null };
      this.state.set(k, row);
    }
    return row;
  }

  /** 시험과 UI 검증용. 공식 모의 상태를 설정한다. */
  setOfficialState(userId: string, externalCourseId: string, educationYear: number, patch: Partial<MockState>): void {
    const row = this.row(userId, externalCourseId, educationYear);
    Object.assign(row, patch);
  }

  async searchCourses(query: string): Promise<AdapterCourse[]> {
    this.touch();
    const q = query.trim();
    return this.courses.filter((c) => !q || c.title.includes(q) || c.externalCourseId.includes(q));
  }

  async getCourse(externalCourseId: string, educationYear: number): Promise<AdapterCourse | null> {
    this.touch();
    return this.courses.find((c) => c.externalCourseId === externalCourseId && c.educationYear === educationYear) ?? null;
  }

  async getEnrollment(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterEnrollment> {
    this.touch();
    return { applicationStatus: this.row(userId, externalCourseId, educationYear).applicationStatus };
  }

  async apply(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterEnrollment> {
    this.touch();
    const row = this.row(userId, externalCourseId, educationYear);
    if (row.applicationStatus === 'not_applied') row.applicationStatus = 'pending';
    return { applicationStatus: row.applicationStatus };
  }

  async getProgress(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterProgress> {
    this.touch();
    return { progressPercent: this.row(userId, externalCourseId, educationYear).progressPercent };
  }

  async getCompletion(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterCompletion> {
    this.touch();
    const row = this.row(userId, externalCourseId, educationYear);
    return { completionStatus: row.completionStatus, completedAt: row.completedAt };
  }

  async getCertificate(userId: string, externalCourseId: string, educationYear: number): Promise<AdapterCertificate> {
    this.touch();
    const row = this.row(userId, externalCourseId, educationYear);
    if (row.completionStatus !== 'completed') return { available: false, fileName: null };
    return { available: true, fileName: `${externalCourseId}-${educationYear}-certificate.pdf` };
  }
}

export function courseKey(course: Pick<TrainingCourse, 'institutionId' | 'externalCourseId' | 'educationYear'>): string {
  return `${course.institutionId}|${course.externalCourseId}|${course.educationYear}`;
}
