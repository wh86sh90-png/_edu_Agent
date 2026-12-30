# M2-2 MacBook 검증 절차

- 작성: 2026-12-30 (KST)
- 대상: 사용자 MacBook
- 범위: 가상 계정과 루프백 모의 기관만 사용한다. 실제 연수기관 로그인, 수강 신청, 유료 API 호출은 하지 않는다.
- M1 API Key, `api-budget.m1-openai.json`, 이전 검증 결과와 이력은 초기화하지 않는다.
- 병합: 이 PR은 사용자 검토 전이다. 병합하지 않는다.

## 1. 한 명령 자동 검증

저장소에서 아래를 실행한다. `npm ci`는 의존성이 없을 때만 필요하다.

```bash
git fetch origin cursor/m2-2-browser-foundation-c836
git checkout cursor/m2-2-browser-foundation-c836
npm ci
npx playwright-core install chromium
npm run m2:mac-browser-verify
```

`npm run m2:mac-browser-verify`는 앱을 빌드한 뒤 `npm run m2:browser-verify`와 `npm run m2:mac-verify -- --skip-build`를 순서대로 실행한다. M1 예산 파일이 있으면 실행 전 내용을 복사해 두고, 실행 후 같은지 비교한다. API Key 저장소, 이전 검증 결과, M1 작업 이력, 모의 LMS 이력이 있으면 해시를 비교한다.

자동으로 확인하는 항목:

- 모의 포털 A·B 과정 검색과 나의 학습방 조회
- 세션 생성 시 모의 기관 등록과 루프백 주소
- 허용 목록 밖 요청, 리다이렉트, 팝업, 비허용 HTTP 메서드 차단. 차단 대상은 로컬 서버이며, 요청이 전달되기 전에 막고 해당 서버 요청 수가 0인지 확인
- 사용자 직접 로그인과 화면 근거 기반 로그인 확인
- 사용자 불일치, 세션 만료, 화면 인식 실패 시 조회 중단
- 조회 중 제어권 인수, 일시정지, 중지. 그 뒤와 계정 불일치 뒤에는 이전 모델 화면을 반환하지 않음
- 같은 기관·사용자 세션의 동시 생성
- 모델 입력에서 개인정보·비밀번호·인증토큰 제외. 과정명 필드는 개별적으로 검사하고, 따옴표가 있는 과정명이 JSON을 깨지 않음
- M2-1 관리 동작과 스키마 3
- M2 실제 호출 게이트 잠금
- M1 예산·키·이력이 있으면 실행 전후 동일

통과하면 마지막에 `M2-2 Mac 통합 검증 통과`가 나온다. 실패하면 `FAIL` 항목을 그대로 기록한다.

실제 기관 주소 `https://edu.cbe.go.kr/` 를 열거나 로그인하지 않는다. 완성형 UI와 Electron IPC 연결은 이 명령 범위가 아니다.

## 2. 아직 확인하지 않은 항목

| 항목 | 상태 |
| --- | --- |
| MacBook에서 `npm run m2:mac-browser-verify` 실측 | **NOT TESTED** |
| 충북교육연수포털 접속 | **BLOCKED** |
| 실제 계정 로그인 | **BLOCKED** |
| Electron IPC와 화면 연결 | **NOT TESTED** |
