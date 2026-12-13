#!/usr/bin/env node
// Cloudflare 리소스를 변경하지 않고 배포 환경의 KV 설정과 secret 이름을 확인한다.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const usage = '사용법: node scripts/deploy/check.mjs production|eval [--kv-only]';
const [environment, ...flags] = process.argv.slice(2);
if (!['production', 'eval'].includes(environment) || flags.length > 1 || flags.some((flag) => flag !== '--kv-only')) {
  console.error(usage);
  process.exit(2);
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const config = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync(resolve(root, 'wrangler.jsonc'), 'utf8'));
if (config.error) {
  console.error('wrangler.jsonc 설정을 읽을 수 없습니다.');
  process.exit(1);
}

const otherEnvironment = environment === 'production' ? 'eval' : 'production';
const bindings = config.config?.env?.[environment]?.kv_namespaces ?? [];
const otherBindings = config.config?.env?.[otherEnvironment]?.kv_namespaces ?? [];
const expectedBindings = ['OAUTH_KV', 'KV'];
const issues = [];
for (const binding of expectedBindings) {
  const entries = bindings.filter((entry) => entry.binding === binding);
  if (entries.length !== 1 || !/^[\da-f]{32}$/i.test(entries[0]?.id ?? '') || /^0{31}[0-4]$/.test(entries[0].id)) {
    issues.push(environment + '의 ' + binding + '에 실제 KV ID를 지정하세요.');
  }
}
const ids = bindings.filter((entry) => expectedBindings.includes(entry.binding) && typeof entry.id === 'string').map((entry) => entry.id.toLowerCase());
if (new Set(ids).size !== ids.length || otherBindings.some((entry) => typeof entry.id === 'string' && ids.includes(entry.id.toLowerCase()))) {
  issues.push('운영 OAuth, 운영 앱, 평가 OAuth, 평가 앱에 서로 다른 KV를 연결하세요.');
}

if (!flags.includes('--kv-only')) {
  const require = createRequire(import.meta.url);
  const wrangler = resolve(dirname(require.resolve('wrangler/package.json')), 'bin/wrangler.js');
  const result = spawnSync(process.execPath, [wrangler, 'secret', 'list', '--env', environment, '--format', 'json'], {
    cwd: root,
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG: 'log' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.status !== 0) {
    issues.push('Cloudflare에서 secret 이름을 조회할 수 없습니다. 로그인과 해당 환경의 Worker 이름을 확인하세요.');
  } else {
    let names;
    try {
      const secrets = JSON.parse(result.stdout);
      names = new Set(secrets.map(({ name }) => name));
    } catch {
      issues.push('Wrangler의 secret 목록 응답을 읽을 수 없습니다.');
    }
    if (names) {
      const required = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COOKIE_ENCRYPTION_KEY', 'TOKEN_ENC_KEY', 'ALLOWED_EMAILS'];
      if (environment === 'eval') required.push('EVAL_SECRET');
      for (const name of required) {
        if (!names.has(name)) issues.push('누락된 secret ' + name);
      }
      if (environment === 'production') {
        for (const name of ['KAKAO_REST_API_KEY', 'HOLIDAY_API_KEY']) {
          if (!names.has(name)) console.info('선택 기능의 secret 미등록 ' + name);
        }
        if (names.has('EVAL_SECRET')) issues.push('운영 Worker에서 EVAL_SECRET을 제거하세요.');
      }
    }
  }
}

if (issues.length) {
  for (const issue of issues) console.error(issue);
  process.exitCode = 1;
} else {
  console.info(environment + (flags.includes('--kv-only') ? ' KV 설정 확인 완료' : ' KV 설정 및 필수 secret 이름 확인 완료'));
}