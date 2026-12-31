# M2-4 MacBook 검증 절차

- 작성: 2026-12-31 (KST)
- 대상: 사용자 MacBook
- 범위: 가상 계정, 루프백 모의 기관, 모의 모델만 사용한다. 실제 연수기관 로그인, 수강 신청, 유료 API 호출은 하지 않는다.
- M1 API Key, `api-budget.m1-openai.json`, 이전 검증 결과와 이력은 초기화하지 않는다.
- 브랜치: `cursor/m2-4-ai-edu-link-impl-c836`
- 기준 커밋: `3eaecec4d7403f78821df86474828e1ee8c7892b`
- MacBook 실측: PASS. 사용자가 2026-12-31 (KST)에 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.
- 병합: 사용자가 MacBook 실측을 완료하고 병합을 승인했다. MacBook 결과는 사용자가 2026-12-31 (KST)에 보고한 사실이다.
- 문서 커밋 `a9297f8d048ee6cba450903e9905db2932cc6559`는 검증 기준 커밋 이후다. 기준 커밋의 코드를 다시 실측한 결과가 아니다.
- M2-4 완료: PR #25 merge commit `28297adc4b5b9782839c3448e3a06b5a4cb30bbe`. 병합 후 main CI verify 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52877624882

## 1. 한 명령 자동 검증

저장소에서 아래를 실행한다. `npm ci`는 의존성이 없을 때만 필요하다.

```bash
git fetch origin cursor/m2-4-ai-edu-link-impl-c836
git checkout cursor/m2-4-ai-edu-link-impl-c836
npm ci
npx playwright-core install chromium
npm run m2:mac-agent-verify
```

검증 기준 커밋은 `3eaecec4d7403f78821df86474828e1ee8c7892b`이다. 이후 문서 커밋은 그 결과를 기록한다.

`npm run m2:mac-agent-verify`는 앱을 빌드한 뒤 M2-4 자연어 조회 화면 검증, M2-3 앱·브라우저 회귀, M2-2 브라우저 회귀, M2-1 회귀를 순서대로 실행한다. M1 예산 파일이 있으면 실행 전 내용을 복사해 두고, 실행 후 같은지 비교한다. API Key 저장소, 이전 검증 결과, M1 작업 이력, 모의 LMS 이력이 있으면 해시를 비교한다.

자동으로 확인하는 항목:

- 일반 사용자 화면의 M2-3 수동 조회 버튼 유지
- 자연어로 본인 필수교육 현황 확인
- 로그인 확인 후 인정 과정 검색과 교육연도 연결
- 학습방 진도 미확인과 공식 이수 미반영
- 수강 신청 자연어 요청 거부
- 수동 과정 검색 유지
- 로그아웃 뒤 이전 자연어 결과 없음
- 검색어가 없을 때 기본 주제로 바꾸지 않음
- 모델 입력에 페이지 전체 문구를 넣지 않음
- M2-3 일시정지·재개·중지·제어권과 사용자 전환
- M2-2 모의 브라우저 회귀
- M2-1 관리 동작과 스키마 3
- M1 예산·키·이력이 있으면 실행 전후 동일

통과하면 마지막에 `M2-4 Mac 통합 검증 통과`가 나온다. 실패하면 `FAIL` 항목을 그대로 기록한다.

실제 기관 주소 `https://edu.cbe.go.kr/` 와 `learning.neti.go.kr` 를 열거나 로그인하지 않는다. 유료 API 키를 넣지 않는다.

## 2. 결과 기록

아래 MacBook 항목은 사용자가 2026-12-31 (KST)에 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.

| 항목 | 결과 |
| --- | --- |
| 기준 커밋 | `3eaecec4d7403f78821df86474828e1ee8c7892b` |
| 브랜치 | `cursor/m2-4-ai-edu-link-impl-c836` |
| MacBook `npm run m2:mac-agent-verify` 실측 | PASS. 사용자가 2026-12-31 (KST)에 보고함 |
| 충북교육연수포털 접속 | BLOCKED |
| 실제 계정 로그인 | BLOCKED |
| 유료 API 호출 | BLOCKED |
| 실제 수강 신청 | BLOCKED |
| 병합 | 사용자 승인 후 merge commit. PR #25 병합 커밋 `28297adc4b5b9782839c3448e3a06b5a4cb30bbe` |
| main CI | 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52877624882 |
| M2-4 | 완료 |

Linux Cloud VM 결과는 [22-M2-4-모의검증.md](./22-M2-4-모의검증.md)에 적는다. 실제 기관 단계는 [21-M2-4-남은-BLOCKED.md](./21-M2-4-남은-BLOCKED.md)에 남긴다.
