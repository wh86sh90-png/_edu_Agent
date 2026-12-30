# M2-3 MacBook 검증 절차

- 작성: 2026-12-30 (KST)
- 대상: 사용자 MacBook
- 범위: 가상 계정과 루프백 모의 기관만 사용한다. 실제 연수기관 로그인, 수강 신청, 유료 API 호출은 하지 않는다.
- M1 API Key, `api-budget.m1-openai.json`, 이전 검증 결과와 이력은 초기화하지 않는다.
- 병합: 이 PR은 사용자 검토 전이다. 병합하지 않는다.
- MacBook 실측: **NOT TESTED**

## 1. 한 명령 자동 검증

저장소에서 아래를 실행한다. `npm ci`는 의존성이 없을 때만 필요하다.

```bash
git fetch origin cursor/m2-3-app-browser-link-c836
git checkout cursor/m2-3-app-browser-link-c836
npm ci
npx playwright-core install chromium
npm run m2:mac-app-verify
```

`npm run m2:mac-app-verify`는 앱을 빌드한 뒤 M2-3 화면·IPC 흐름, M2-2 브라우저 회귀, M2-1 회귀를 순서대로 실행한다. M1 예산 파일이 있으면 실행 전 내용을 복사해 두고, 실행 후 같은지 비교한다. API Key 저장소, 이전 검증 결과, M1 작업 이력, 모의 LMS 이력이 있으면 해시를 비교한다.

자동으로 확인하는 항목:

- 일반 사용자 기관 선택과 브라우저 실행
- 사용자 로그인 화면 열기와 로그인 상태 확인
- 로그인 확인 전 조회 실패
- 과정 검색과 나의 학습방·진도 조회
- 조회 시각, 출처, 실패 사유 표시
- 일시정지, 재개, 중지, 제어권 인수와 반환
- 계정 미연결 실패
- 실패 조회를 정상 결과로 저장하지 않음
- 로그아웃 뒤 이전 과정명·진도·조회 기록이 화면에 없음
- 다음 사용자 화면에 이전 사용자 조회 결과가 없음
- 다른 기관으로 전환하면 이전 브라우저 세션이 끝나고 다시 로그인해야 함
- M2-1 관리 동작과 스키마 3
- M2-2 모의 브라우저 회귀
- M1 예산·키·이력이 있으면 실행 전후 동일

통과하면 마지막에 `M2-3 Mac 통합 검증 통과`가 나온다. 실패하면 `FAIL` 항목을 그대로 기록한다.

실제 기관 주소 `https://edu.cbe.go.kr/` 와 `learning.neti.go.kr` 를 열거나 로그인하지 않는다.

## 2. 아직 확인하지 않은 항목

| 항목 | 상태 |
| --- | --- |
| MacBook에서 `npm run m2:mac-app-verify` 실측 | **NOT TESTED** |
| 충북교육연수포털 접속 | **BLOCKED** |
| 실제 계정 로그인 | **BLOCKED** |
