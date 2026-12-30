# M2-1 MacBook 검증 절차

- 작성: 2026-12-30 (KST)
- 대상: 사용자 MacBook
- 범위: 가상 계정과 모의 기관만 사용한다. 실제 연수기관 로그인, 수강 신청, 유료 API 호출은 하지 않는다.
- M1 API Key와 `api-budget.m1-openai.json`은 초기화하지 않는다.

이 절차는 PR 검토용이다. 병합 전에 사용자가 확인한다.

## 1. 준비

```bash
git fetch origin cursor/m2-1-internal-management-c836
git checkout cursor/m2-1-internal-management-c836
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

M1 예산 파일을 시험 전에 복사해 두고, 시험 후 내용이 같은지 확인한다.

```bash
BUDGET="$HOME/Library/Application Support/ai-provider-test-lab/lab/api-budget.m1-openai.json"
if [ -f "$BUDGET" ]; then cp "$BUDGET" /tmp/api-budget.m1-openai.before.json; fi
```

## 2. 앱 실행

```bash
npm run dev
```

화면 아래쪽 **M2-1 필수교육 관리**에서 확인한다.

가상 계정:

- 관리자: `admin` / `mock-admin-pass`
- 일반 사용자: `learner1` 또는 `learner2` / `mock-learner-pass`

## 3. 확인 항목

1. M2 예산이 `0/120회`, `$0.0000 / $0.20`이고 실제 호출이 **잠금**인지 확인한다.
2. 관리자로 로그인해 2026 필수교육, 두 기관 인정 과정, 실제 자동화 비활성, 집계 연도 2026의 조직별 현황을 확인한다.
3. 이수기한 또는 제출기한을 바꾸고 저장한 뒤 변경 이력이 남는지 확인한다. 기존 필수교육의 교육연도를 바꾸는 저장은 거부되어야 한다.
3-1. 새 필수교육 연도를 2027로 등록한 뒤, `learner1`의 2027 현황이 미이수이고 2026 이수 기록은 남아 있는지 확인한다. 집계 연도를 2027로 바꾸면 2026 이수 수가 섞이지 않아야 한다.
4. 과정 ID와 교육연도를 입력해 과정을 등록·인정한다. 같은 기관·과정 ID·교육연도를 다시 등록하면 거부되는지 확인한다.
5. 로그아웃 후 `learner1`로 로그인한다. 진도는 **미확인**, 신청은 **미신청**, 학습 지원은 **비활성화**여야 한다.
6. **모의 신청** 후 상태가 **신청 대기**인지 확인한다.
7. **모의 진도 0% 반영** 후 진도가 **0%**, 신청이 **신청 완료**, 출처가 `mock`인지 확인한다.
8. **모의 이수 반영**과 **이수증 등록** 후 이수 완료·등록 상태를 확인한다.
9. 관리자로 다시 로그인해 이수증 **검증**, **제출**, 필요하면 **반려**를 확인한다.
10. 학습 지원을 켠 뒤 **학습 지원 요청**을 누르면 모델 호출이 실행되지 않는다는 메시지가 나와야 한다.
11. `learner2`로 로그인해 `learner1`의 현황을 수정할 수 없는지 확인한다.
12. 앱을 종료했다가 다시 실행하고 `learner1`로 로그인한다. 이전 이수·진도·이수증 상태가 유지되어야 한다.
13. 시험 전후 M1 예산 파일이 같은지 확인한다.

## 4. 보존 확인

```bash
if [ -f /tmp/api-budget.m1-openai.before.json ]; then
  cmp "$BUDGET" /tmp/api-budget.m1-openai.before.json && echo "M1 예산 파일 동일"
fi
ls "$HOME/Library/Application Support/ai-provider-test-lab/lab/api-budget.m2-openai.json" 2>/dev/null || echo "M2 예산 파일은 실제 호출이 없으면 생성되지 않을 수 있음"
```

실제 기관 주소로 로그인하거나 문의 초안을 발송하지 않는다. 문의 초안은 [04-기관문의초안.md](./04-기관문의초안.md)에만 저장되어 있다.
