# M2-4 남은 BLOCKED

- 작성: 2026-12-30 (KST)
- 갱신: 2026-12-31 (KST). M2-4 모의 구현과 Linux 검증을 반영했다. MacBook M2-4 실측은 사용자가 완료했다고 보고했다. 실제 기관 접속, 유료 API 호출, 실제 수강 신청은 별도 승인 전까지 보류한다.
- 설계 PR #24 merge commit: `bf38a741dc683a6eb49651b2fa4d48ccf8ad27df`
- 설계 병합 후 main CI: 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52836858637
- MacBook 검증 기준 커밋: `3eaecec4d7403f78821df86474828e1ee8c7892b`
- MacBook M2-4 실측: **PASS**. 사용자가 2026-12-31 (KST)에 보고한 사실이다. 에이전트가 MacBook에서 다시 실행한 결과가 아니다.
- 이 문서 커밋은 검증 기준 커밋 이후다. 문서 커밋 자체를 MacBook에서 다시 실측한 결과가 아니다.
- 구현 PR #25 merge commit: `28297adc4b5b9782839c3448e3a06b5a4cb30bbe`
- 병합 후 main CI: 통과. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52877624882
- 완료 기록: PR #25 병합과 main CI 통과 이후 후속 문서 브랜치에서 갱신했다. MacBook 결과는 사용자가 2026-12-31 (KST)에 보고한 사실이다. M2-4는 완료했다. 실제 기관 단계는 계속 BLOCKED이다.

| 단계 | 상태 | 이유 |
| --- | --- | --- |
| 충북교육연수포털 접속 | **BLOCKED** | 기관 허용 범위 확인과 별도 승인 전. `https://edu.cbe.go.kr/` 를 열지 않음 |
| 배움누리터 접속 | **BLOCKED** | `learning.neti.go.kr` 를 열지 않음 |
| 실제 계정 로그인·추가 인증 | **BLOCKED** | 모의에서만 확인 |
| 실제 과정 검색·학습방 조회 | **BLOCKED** | 실제 화면 구조는 **NOT TESTED** |
| 실제 기관 결과를 필수교육에 반영 | **NOT TESTED** | 모의 조회를 공식 이수로 저장하지 않음 |
| 사용자 승인 수강 신청 | **BLOCKED** | 실제 신청 금지 |
| 학습 페이지 지원 | **NOT TESTED** | 이후 단계 |
| 공식 이수·이수증 PDF | **NOT TESTED** | 이후 단계 |
| 이수증 OCR | **NOT TESTED** | M4 범위 |
| 실제 OpenAI 호출 | **BLOCKED** | M2 실행 게이트 잠금. 상한 120회·$0.20은 설계에만 유지 |
| 기관 문의 발송 | **BLOCKED** | 초안만 저장. 발송하지 않음 |
| M2-4 구현 | 모의 범위 구현 | 실제 기관·유료 API·실제 신청은 포함하지 않음 |
| M2-4 모의 검증 | Linux PASS | [22-M2-4-모의검증.md](./22-M2-4-모의검증.md). Linux 결과는 이전 기록 그대로이며 MacBook 실측이 아님 |
| MacBook M2-4 실측 | **PASS** | 사용자가 2026-12-31 (KST)에 기준 커밋 `3eaecec4d7403f78821df86474828e1ee8c7892b`에서 `npm run m2:mac-agent-verify` 통과를 보고함. 에이전트가 MacBook에서 다시 실행한 결과가 아님 |

실제 기관 단계로 넘어가려면 기관 허용 범위 확인, 사용자 승인, 개인정보 전송 범위 확인이 필요하다. 그 전에는 실제 자동화를 성공으로 기록하지 않는다.

M1 API Key, 누적 예산, 기존 데이터, 검증 이력은 유지한다.
