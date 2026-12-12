import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // 통합 테스트(I2)는 실제 Google 캘린더를 쓰므로 기본 실행에서 뺀다: npm run test:integration
    exclude: ['test/integration/**', 'node_modules/**'],
  },
});
