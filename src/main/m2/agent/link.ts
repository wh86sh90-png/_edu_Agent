import type { CourseResult, LearnerTopicView, TrainingCourse } from '../../../shared/m2Types';
import type { EducationAgentLinkedCourse, EducationAgentTopicView } from '../../../shared/m2AgentIpc';

export function progressLabel(value: number | null): string {
  if (value === null) return '미확인';
  return `${value}%`;
}

export function topicViewsForAnswer(topics: LearnerTopicView[]): EducationAgentTopicView[] {
  return topics.map((topic) => ({
    title: topic.title,
    educationYear: topic.educationYear,
    requiredHours: topic.requiredHours,
    completionDeadline: topic.completionDeadline,
    certificateSubmissionDeadline: topic.certificateSubmissionDeadline,
    completionStatus: topic.completionStatus,
    courseTitle: topic.courseTitle,
    progressPercent: topic.progressPercent,
    progressLabel: progressLabel(topic.progressPercent),
  }));
}

export function linkLookupCourse(input: {
  externalCourseId: string;
  title: string;
  educationYear: number | null;
  linkedCourseId: string | null;
  browserProgressPercent?: number | null;
  browserCompleted?: boolean | null;
  courses: TrainingCourse[];
  topics: LearnerTopicView[];
  recognitions: Array<{ topicId: string; courseId: string }>;
  courseResults: Array<Pick<CourseResult, 'courseId' | 'progressPercent' | 'completionStatus'>>;
}): EducationAgentLinkedCourse {
  const linked = input.linkedCourseId ? input.courses.find((course) => course.id === input.linkedCourseId) : undefined;
  const recognizedTopicTitles = linked
    ? input.topics
        .filter((topic) => input.recognitions.some((row) => row.topicId === topic.topicId && row.courseId === linked.id))
        .map((topic) => topic.title)
    : [];
  const official = linked ? input.courseResults.find((row) => row.courseId === linked.id) : undefined;
  const officialProgress = official ? official.progressPercent : linked ? null : null;
  return {
    externalCourseId: input.externalCourseId,
    title: input.title,
    educationYear: input.educationYear,
    linkedCourseId: linked?.id ?? null,
    linkedCourseTitle: linked?.title ?? null,
    recognized: recognizedTopicTitles.length > 0,
    recognizedTopicTitles,
    officialProgressPercent: officialProgress,
    officialProgressLabel: linked ? progressLabel(officialProgress) : '미연결',
    officialCompletionStatus: official?.completionStatus ?? (linked ? 'not_completed' : null),
    browserProgressPercent: input.browserProgressPercent === undefined ? null : input.browserProgressPercent,
    browserProgressLabel: input.browserProgressPercent === undefined ? null : progressLabel(input.browserProgressPercent),
    browserCompleted: input.browserCompleted === undefined ? null : input.browserCompleted,
    linkState: linked ? 'linked' : 'unlinked',
  };
}

export function snapshotOfficialRecords(
  results: Array<Pick<CourseResult, 'courseId' | 'progressPercent' | 'completionStatus'>>,
): string {
  return JSON.stringify(
    [...results]
      .map((row) => ({ courseId: row.courseId, progressPercent: row.progressPercent, completionStatus: row.completionStatus }))
      .sort((a, b) => a.courseId.localeCompare(b.courseId)),
  );
}
