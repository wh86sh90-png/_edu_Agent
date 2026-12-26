import tseslint from 'typescript-eslint';

/** 모듈 경계: 공급사 구현은 조립부(main/index.ts)와 자기 연결 조립 파일에서만 import 한다. */
const restrict = (patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });
const PROVIDER_IMPL = ['**/providers/openai-chatgpt/*', '**/api/openaiApiClient', '**/api/anthropicApiClient', '**/api/geminiApiClient'];

export default tseslint.config(
  { ignores: ['out/**', 'node_modules/**', 'dist/**', 'coverage/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  { files: ['scripts/**/*.mjs'], rules: { 'no-console': 'off' }, languageOptions: { globals: { process: 'readonly', console: 'readonly', fetch: 'readonly', WebSocket: 'readonly' } } },
  {
    // 구독 워크플로우(lab/runner.ts, lab/toolLoop.ts)와 도구 정의(tools/)의 공급사 타입 import 는 아직 남아 있다(구현계획 10 문서 5장 3·4번).
    files: ['src/main/api/apiLab.ts'],
    rules: restrict([{ group: [...PROVIDER_IMPL, '**/providers/**', '**/credentials/**', '**/net/**', '**/live/**', 'electron'], message: '워크플로우는 공급사·인증·전송 모듈을 직접 import 하지 않는다' }]),
  },
  {
    files: ['src/main/api/apiIpc.ts'],
    rules: restrict([{ group: PROVIDER_IMPL, message: 'IPC 는 공급사 구현을 직접 import 하지 않는다' }]),
  },
  {
    files: ['src/main/api/openaiApiClient.ts', 'src/main/api/anthropicApiClient.ts', 'src/main/api/geminiApiClient.ts'],
    rules: restrict([{ group: ['**/providers/**', '**/lab/**', '**/credentials/**'], message: 'API 클라이언트는 다른 공급사·워크플로우·자격증명 구현을 import 하지 않는다' }]),
  },
  {
    files: ['src/main/providers/**/*.ts'],
    rules: restrict([{ group: ['**/api/**', '**/lab/**'], message: '구독 모듈은 API 모듈과 워크플로우를 import 하지 않는다' }]),
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: restrict([{ group: ['**/main/**'], message: 'renderer 는 main 모듈을 import 하지 않는다' }]),
  },
);
