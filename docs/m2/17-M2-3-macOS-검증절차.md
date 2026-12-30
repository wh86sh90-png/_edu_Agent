# M2-3 MacBook 검증 절차

- 작성: 2026-12-30 (KST)
- 대상: 사용자 MacBook
- 범위: 가상 계정과 루프백 모의 기관만 사용한다. 실제 연수기관 로그인, 수강 신청, 유료 API 호출은 하지 않는다.
- M1 API Key, `api-budget.m1-openai.json`, 이전 검증 결과와 이력은 초기화하지 않는다.
- 기준 커밋: `7957216ee723ceeaf423ae62dd8ff68d222aaf5c`
- 병합: 사용자가 MacBook 실측을 완료하고 병합을 승인했다. MacBook 결과는 사용자가 2026-12-30 (KST)에 보고한 사실이다.
- 문서 커밋 `fe11023651851ec4b90940cbd1e7c4ac14f3b7e8`는 검증 기준 커밋 이후다. 기준 커밋의 코드를 다시 실측한 결과가 아니다.
- M2-3 완료: PR #23 merge commit `583f4cc576d4acc0ae5113b44e23ce10447aa263`. 병합 후 main CI verify 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52758715933

## 1. 한 명령 자동 검증

저장소에서 아래를 실행한다. `npm ci`는 의존성이 없을 때만 필요하다.

```bash
git fetch origin cursor/m2-3-app-browser-link-c836
git checkout cursor/m2-3-app-browser-link-c836
npm ci
npx playwright-core install chromium
npm run m2:mac-app-verify
```

검증 기준 커밋은 `7957216ee723ceeaf423ae62dd8ff68d222aaf5c`이다. 이후 문서 커밋은 그 결과를 기록한다.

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

## 2. 결과 기록

아래 MacBook 항목은 사용자가 2026-12-30 (KST)에 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.

| 항목 | 결과 |
| --- | --- |
| 기준 커밋 | `7957216ee723ceeaf423ae62dd8ff68d222aaf5c` |
| MacBook `npm run m2:mac-app-verify` 실측 | PASS. 사용자가 M2-3 Mac 통합 검증 통과를 보고함 |
| 충북교육연수포털 접속 | BLOCKED |
| 실제 계정 로그인 | BLOCKED |
| 유료 API 호출 | BLOCKED |
| 실제 수강 신청 | BLOCKED |
| 병합 | 사용자 승인 후 merge commit. PR #23 병합 커밋 `583f4cc576d4acc0ae5113b44e23ce10447aa263` |
| main CI | 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52758715933 |
| M2-3 | 완료 |

Linux Cloud VM 결과는 [15-M2-3-모의검증.md](./15-M2-3-모의검증.md)에 적는다. 실제 기관 단계는 [16-M2-3-남은-BLOCKED.md](./16-M2-3-남은-BLOCKED.md)에 남긴다.
