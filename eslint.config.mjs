// 모듈 경계 규칙 (docs/PRD.md '아키텍처와 모듈 경계', docs/decisions.md D-41)
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const ADAPTERS = 'calendar|kr|travel|store|auth';
const DOMAIN = 'parse|validate|recur|speak|slots';
const ENTRY = 'tools|mcp|deps|index';

/** importer 폴더에서 금지할 다른 폴더 정규식 */
const forbid = (dirs, message) => ({
  'no-restricted-imports': [
    'error',
    { patterns: [{ regex: `(^|/)(${dirs})(/|\\.ts$|$)`, message }] },
  ],
});

const domainOthers = (self) =>
  DOMAIN.split('|')
    .filter((d) => d !== self)
    .join('|');

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', '.wrangler/**', 'worker-configuration.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Node로 도는 스크립트
  {
    files: ['scripts/**/*.mjs', 'eval/**/*.{ts,mjs}', '*.config.{ts,mjs}'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', fetch: 'readonly', URL: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // 도메인: 어댑터·도구·다른 도메인 import 금지 (같은 모듈 안과 contracts는 허용)
  ...DOMAIN.split('|').map((d) => ({
    files: [`src/${d}/**/*.ts`],
    rules: forbid(
      `${ADAPTERS}|${ENTRY}|${domainOthers(d)}`,
      `도메인(${d})은 contracts와 자기 폴더만 import합니다. 필요한 값은 인자로 받으세요.`,
    ),
  })),
  // 어댑터: 도메인·도구 import 금지
  {
    files: [`src/{${ADAPTERS.split('|').join(',')}}/**/*.ts`],
    rules: forbid(`${DOMAIN}|${ENTRY}`, '어댑터는 판단하지 않습니다. 도메인·도구를 import하지 마세요.'),
  },
  // 현재 시각은 Clock 포트로만 (D-01). deps.ts·auth만 예외
  {
    files: ['src/**/*.ts'],
    ignores: ['src/deps.ts', 'src/auth/**', 'src/index.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: '현재 시각은 deps.clock.now() 또는 ctx.now로 받으세요 (D-01).',
        },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: '현재 시각은 deps.clock.now() 또는 ctx.now로 받으세요 (D-01).',
        },
      ],
    },
  },
  // 로그는 deps.log로만 (D-20)
  {
    files: ['src/**/*.ts'],
    ignores: ['src/deps.ts', 'src/index.ts'],
    rules: { 'no-console': 'error' },
  },
);
