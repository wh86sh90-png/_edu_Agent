import type { InstitutionSession } from './session';
import { sanitizeForModel } from './privacy';
import type { CourseSearchHit, ModelScreenPayload, MyRoomRow } from './types';

export interface ReadOnlyToolResult<T> {
  data: T;
  model: ModelScreenPayload | null;
}

/** 읽기 전용 과정 검색. 신청·학습 조작은 하지 않는다. */
export async function searchCoursesTool(session: InstitutionSession, query: string): Promise<ReadOnlyToolResult<CourseSearchHit[]>> {
  const recognized = await session.searchCourses(query);
  const model = sanitizeForModel({
    profile: session.profile,
    payload: {
      institutionId: session.profile.institutionId,
      screen: recognized.screen,
      url: recognized.snapshot.url,
      title: recognized.snapshot.title,
      text: recognized.snapshot.text,
      elements: recognized.snapshot.elements.map((el) => ({ ref: el.ref, role: el.role, name: el.name })),
      loginState: recognized.loginState,
    },
  });
  return { data: recognized.courses, model };
}

/** 읽기 전용 나의 학습방 조회. */
export async function lookupMyRoomTool(session: InstitutionSession): Promise<ReadOnlyToolResult<MyRoomRow[]>> {
  const recognized = await session.lookupMyRoom();
  const model = sanitizeForModel({
    profile: session.profile,
    payload: {
      institutionId: session.profile.institutionId,
      screen: recognized.screen,
      url: recognized.snapshot.url,
      title: recognized.snapshot.title,
      text: recognized.snapshot.text,
      elements: recognized.snapshot.elements.map((el) => ({ ref: el.ref, role: el.role, name: el.name })),
      loginState: recognized.loginState,
    },
  });
  return { data: recognized.myRoom, model };
}

export const M2_BROWSER_TOOLS = ['search_courses', 'lookup_my_room'] as const;
