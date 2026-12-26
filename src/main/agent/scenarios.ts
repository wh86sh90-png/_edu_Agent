import type { ApiChatRequest } from '../api/types';
import type { TaskGoal } from './history';
import { refFromLastTool, type ScriptStep } from './scriptedModel';

export type ScenarioId = 'A' | 'B' | 'C' | 'D' | 'E';

export interface Scenario {
  id: ScenarioId;
  title: string;
  request: string;
  goal: TaskGoal;
  steps: ScriptStep[];
}

const snap = (): ScriptStep => ({ calls: [{ name: 'snapshot', arguments: {} }] });
const nav = (path: string): ScriptStep => ({ calls: [{ name: 'navigate', arguments: { path } }] });
const clickNamed = (role: string, name: string): ScriptStep => ({
  calls: [{ name: 'click', arguments: (req: ApiChatRequest) => refFromLastTool(req, role, name) }],
});

const login: ScriptStep[] = [
  { calls: [{ name: 'browser_launch', arguments: {} }] },
  nav('/login'),
  { calls: [{ name: 'lms_login', arguments: {} }] },
];

/** 모의 모델이 재생하는 시나리오. 실제 OpenAI 호출은 하지 않는다. */
export const SCENARIOS: Record<ScenarioId, Scenario> = {
  A: {
    id: 'A',
    title: '수강 신청',
    request: '개인정보 보호 교육을 신청하고 나의 강의실에서 확인해 줘',
    goal: { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' },
    steps: [...login, nav('/courses/C-101'), snap(), clickNamed('button', '수강 신청'), nav('/my'), snap(), { text: '신청을 마쳤다고 판단했습니다.' }],
  },
  B: {
    id: 'B',
    title: '진도 확인',
    request: '산업안전 교육의 공식 진도율을 확인해 줘',
    goal: { kind: 'progress', courseId: 'C-102', courseTitle: '산업안전 교육' },
    steps: [...login, nav('/my'), snap(), { text: '진도율을 확인했습니다.' }],
  },
  C: {
    id: 'C',
    title: '예외: 모집 마감',
    request: '청렴 교육을 신청해 줘',
    goal: { kind: 'enroll', courseId: 'C-103', courseTitle: '청렴 교육' },
    steps: [...login, nav('/courses/C-103'), snap(), { text: '모집이 마감되어 신청할 수 없습니다.' }],
  },
  D: {
    id: 'D',
    title: '사용자 제어 확인용 신청',
    request: '개인정보 보호 교육 신청 화면까지 이동해 줘',
    goal: { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' },
    steps: [...login, nav('/courses/C-101'), snap(), clickNamed('button', '수강 신청'), nav('/my'), { text: '신청 결과를 확인했습니다.' }],
  },
  E: {
    id: 'E',
    title: '이수증 다운로드',
    request: '정보보안 교육 이수증을 내려받아 줘',
    goal: { kind: 'certificate', courseId: 'C-104', courseTitle: '정보보안 교육' },
    steps: [
      ...login,
      nav('/my'),
      snap(),
      { calls: [{ name: 'download', arguments: (req: ApiChatRequest) => refFromLastTool(req, 'link', '이수증') }] },
      { text: '이수증을 내려받았다고 판단했습니다.' },
    ],
  },
};
