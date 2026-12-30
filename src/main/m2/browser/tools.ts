import { businessModelPayload, sanitizeForModel } from './privacy';
import type { InstitutionSession } from './session';
import type { CourseSearchHit, ModelScreenPayload, MyRoomRow } from './types';

export interface ReadOnlyToolResult<T> {
  data: T;
  model: ModelScreenPayload | null;
}

/** 읽기 전용 과정 검색. 신청·학습 조작은 하지 않는다. 모델에는 최소 업무 필드만 넘긴다. */
export async function searchCoursesTool(session: InstitutionSession, query: string): Promise<ReadOnlyToolResult<CourseSearchHit[]>> {
  const data = await session.searchCourses(query);
  const model = sanitizeForModel({
    profile: session.profile,
    payload: businessModelPayload({
      institutionId: session.profile.institutionId,
      screen: 'search',
      loginState: session.view().loginState,
      courses: data,
    }),
  });
  return { data, model };
}

/** 읽기 전용 나의 학습방 조회. */
export async function lookupMyRoomTool(session: InstitutionSession): Promise<ReadOnlyToolResult<MyRoomRow[]>> {
  const data = await session.lookupMyRoom();
  const model = sanitizeForModel({
    profile: session.profile,
    payload: businessModelPayload({
      institutionId: session.profile.institutionId,
      screen: 'my_room',
      loginState: session.view().loginState,
      myRoom: data,
    }),
  });
  return { data, model };
}

export const M2_BROWSER_TOOLS = ['search_courses', 'lookup_my_room'] as const;
