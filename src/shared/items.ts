export interface LabItem {
  id: number;
  key: string;
  title: string;
}

/** 검증 항목 10개(원 지시서 순서). */
export const LAB_ITEMS: readonly LabItem[] = [
  { id: 1, key: 'auth', title: '공식 구독 인증' },
  { id: 2, key: 'models', title: '모델 목록 조회' },
  { id: 3, key: 'text', title: '텍스트 추론' },
  { id: 4, key: 'streaming', title: '스트리밍 응답' },
  { id: 5, key: 'image', title: '이미지 분석' },
  { id: 6, key: 'tools', title: '도구 호출(가상 교육진도 조회)' },
  { id: 7, key: 'persistence', title: '앱 재시작 후 인증 유지' },
  { id: 8, key: 'disconnect', title: '연결 해제' },
  { id: 9, key: 'usage', title: '구독 사용량/과금 확인' },
  { id: 10, key: 'limits', title: '한도/오류 처리' },
];
