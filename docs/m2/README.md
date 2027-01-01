# M2 문서

- [M2 실제 연수기관 연동 계획](./01-실제연수기관-연동계획.md): 실제 연동은 기관 API가 아니라 AI 브라우저 조작으로 한다. 첫 대상은 충북교육연수포털이다. 실제 접속은 아직 하지 않았다.
- [M2-0 단재교육연수원 사전 검토](./02-M2-0-단재교육연수원-사전검토.md): 2026-12-28 공개 공식 자료 조사. 단재교육연수원은 운영 기관 맥락으로 유지한다.
- [M2-1 데이터 모델](./03-M2-1-데이터모델.md): 스키마 3. 교육연도, 주제 제출, 요구시간, 저장 규칙.
- [기관 문의 초안](./04-기관문의초안.md): 저장만 하고 발송하지 않은 문의 초안.
- [M2-1 MacBook 검증 절차](./05-M2-1-macOS-검증절차.md): `npm run m2:mac-verify` 한 명령과 남은 화면 확인.
- [M2-1 검증 매트릭스](./06-M2-1-검증매트릭스.md): Linux와 MacBook 검증 결과. 실제 기관 연동은 BLOCKED.
- [M2-1 정합성 수정](./07-M2-1-정합성-수정.md): 수정 전 재현과 수정 후 검증.
- [M2-1 제출 상태와 교육시간](./08-M2-1-제출상태-교육시간.md): 주제 제출 분리와 요구시간 충족 규칙.
- [브라우저 연동 아키텍처](./09-브라우저-연동-아키텍처.md): 공통 브라우저 에이전트와 기관별 설정 분리.
- [M2-2 범위](./10-M2-2-범위.md): 모의 기관 브라우저 연동 기반. 실제 기관은 열지 않는다. Electron IPC·화면 연결은 M2-3이다.
- [M2-2 모의 검증](./11-M2-2-모의검증.md): 모의 포털 검증 결과. Linux 결과와 사용자 MacBook 보고를 구분한다.
- [M2-2 남은 BLOCKED](./12-M2-2-남은-BLOCKED.md): 실제 기관 단계는 계속 BLOCKED. MacBook M2-2 실측은 완료. Electron IPC·화면 연결은 아직 M2-3.
- [M2-2 MacBook 검증 절차](./13-M2-2-macOS-검증절차.md): `npm run m2:mac-browser-verify` 한 명령. 사용자가 기준 커밋 `b8ffb9bc41fa35ac5d394e467e2bd1382cb223c2`에서 실측을 통과했다고 보고했고, 병합을 승인했다.
- [M2-3 범위](./14-M2-3-범위.md): 앱과 모의 브라우저 연결. M2-3은 완료했다. MacBook 검증 기준 커밋은 `7957216ee723ceeaf423ae62dd8ff68d222aaf5c`이고 결과는 사용자 보고다. PR #23 merge commit은 `583f4cc576d4acc0ae5113b44e23ce10447aa263`이다.
- [M2-3 모의 검증](./15-M2-3-모의검증.md): 화면·IPC 흐름, 연도 연결, 사용자 전환, 기존 저장본 호환과 회귀 결과. Linux 결과와 사용자 MacBook 보고를 구분한다.
- [M2-3 남은 BLOCKED](./16-M2-3-남은-BLOCKED.md): 실제 기관 단계는 계속 BLOCKED. MacBook M2-3 실측은 완료로 기록한다.
- [M2-3 MacBook 검증 절차](./17-M2-3-macOS-검증절차.md): `npm run m2:mac-app-verify` 한 명령. 사용자가 기준 커밋 `7957216ee723ceeaf423ae62dd8ff68d222aaf5c`에서 실측을 통과했다고 2026-12-30 (KST)에 보고했고, 병합을 승인했다.
- [M2-4 범위](./18-M2-4-범위.md): M1 AI 브라우저 에이전트와 M2 필수교육 관리 연결. M2-4는 완료했다. MacBook 검증 기준 커밋은 `3eaecec4d7403f78821df86474828e1ee8c7892b`이고 결과는 사용자 보고다. PR #25 merge commit은 `28297adc4b5b9782839c3448e3a06b5a4cb30bbe`이다.
- [M2-4 설계](./19-M2-4-설계.md): 자연어 조회, 현황 연결, 기관 화면 차이, 로그인 만료, 제어권, 모의 우선 검증.
- [M2-4 검증 계획](./20-M2-4-검증계획.md): 모의 검증 항목. Linux T1–T16은 PASS, T17–T19는 BLOCKED. MacBook 실측은 사용자가 2026-12-31 (KST)에 PASS를 보고했다.
- [M2-4 남은 BLOCKED](./21-M2-4-남은-BLOCKED.md): 실제 기관 접속, 유료 API, 실제 수강 신청은 별도 승인 전까지 BLOCKED. MacBook M2-4 실측은 사용자 보고 PASS로 기록한다.
- [M2-4 모의 검증](./22-M2-4-모의검증.md): Linux 모의 검증 결과. MacBook 결과와 구분한다. MacBook PASS는 사용자 보고다.
- [M2-4 MacBook 검증 절차](./23-M2-4-macOS-검증절차.md): `npm run m2:mac-agent-verify` 한 명령. 사용자가 기준 커밋 `3eaecec4d7403f78821df86474828e1ee8c7892b`에서 실측을 통과했다고 2026-12-31 (KST)에 보고했고, 병합을 승인했다.
- [M2 LIVE 실측 준비](./24-M2-LIVE-실측준비.md): 닫힌 게이트, 모의 기관, LIVE L3 준비. 유료 호출은 별도 승인 전이다.
- [M2 LIVE 검증 계획](./25-M2-LIVE-검증계획.md): 시나리오별 호출 상한과 예상 비용. MacBook LIVE L1 2차와 LIVE L2는 사용자 보고 PASS다. LIVE L3는 NOT TESTED다.
- [M2 LIVE 승인 후 절차](./26-M2-LIVE-승인후-절차.md): 별도 승인 후에만 쓰는 LIVE L3 명령.
- [M2 LIVE 검증 매트릭스](./27-M2-LIVE-검증매트릭스.md): Linux와 사용자 MacBook 결과를 구분한다. MacBook MOCK L1~L4는 사용자가 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`에서 PASS를 보고했다. MacBook LIVE L1 1차는 FAIL, 2차는 PASS다. MacBook LIVE L2는 사용자 보고 PASS다. LIVE L3는 NOT TESTED, 실제 기관 접속과 실제 수강 신청은 BLOCKED다.

사용자가 MacBook에서 기준 커밋 `fa6840221c3ab70b8dc294ce04982da300a15a92`의 MOCK L1~L4 PASS, 실제 API 호출 0, 비용 0을 보고했다. 이 결과는 사용자 보고이며 에이전트가 MacBook에서 다시 실행한 결과가 아니다. MacBook LIVE L1 1차는 커밋 `32a84b63`에서 사용자 보고 FAIL, 2차는 커밋 `0bed938`에서 사용자 보고 PASS다. MacBook LIVE L2는 기준 커밋 `47d03a2`에서 사용자 보고 PASS다. 다음 LIVE 실측 대상은 모의 기관 LIVE L3뿐이다. LIVE L3는 아직 NOT TESTED다. L4 이후 LIVE, 실제 기관 접속, 실제 수강 신청은 BLOCKED다.

M2-1 현재 구현과 스키마 3은 유지한다. 이후 실제 기관 결과는 이 내부 관리로 받는다. M2-3은 모의 기관에서 앱과 브라우저를 연결했고 완료했다. M2-4는 모의 기관에서 자연어 필수교육 조회를 연결했고 완료했다. MacBook 실측은 사용자가 기준 커밋 `3eaecec4d7403f78821df86474828e1ee8c7892b`에서 통과를 보고했다. 이후 문서 커밋은 그 결과를 기록하며 새로운 MacBook 재실측이 아니다. PR #25 merge commit은 `28297adc4b5b9782839c3448e3a06b5a4cb30bbe`이다. 병합 후 main CI verify가 통과했다. https://github.com/wh86sh90-png/_edu_Agent/actions/runs/52877624882 화면 개선은 M3 항목으로 기록한다. 실제 기관 접속, 유료 API 호출, 실제 수강 신청은 별도 승인 전까지 보류한다. M1 API Key, 누적 예산, 기존 데이터, 검증 이력은 유지한다.
