/**
 * M2-2 모의 기관 브라우저 기반 검증.
 * 실제 기관, 유료 API, 수강 신청은 사용하지 않는다.
 */
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['vitest', 'run', 'tests/unit/m2BrowserPolicy.test.ts', 'tests/integration/m2BrowserFoundation.test.ts'], {
  stdio: 'inherit',
  env: process.env,
});
if (result.status !== 0) {
  console.error('M2-2 모의 브라우저 검증 실패');
  process.exit(result.status ?? 1);
}
console.log('M2-2 모의 브라우저 검증 통과');
