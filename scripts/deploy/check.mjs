#!/usr/bin/env node
// Read deployment configuration locally and optionally list remote secret names.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const environments = ['production', 'eval'];
const requiredBindings = ['OAUTH_KV', 'KV'];
const oauthSecrets = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COOKIE_ENCRYPTION_KEY', 'TOKEN_ENC_KEY', 'ALLOWED_EMAILS'];
const optionalProductionSecrets = ['KAKAO_REST_API_KEY', 'HOLIDAY_API_KEY'];
const usage = '사용법: node scripts/deploy/check.mjs production|eval [--offline|--kv-only]';

function bindingsOf(config, name) {
  const value = config.env?.[name]?.kv_namespaces;
  return Array.isArray(value) ? value : [];
}

function reportIds(config, name, issues) {
  const bindings = bindingsOf(config, name);
  const ids = [];
  for (const binding of requiredBindings) {
    const entries = bindings.filter((entry) => entry?.binding === binding);
    const id = entries[0]?.id;
    if (entries.length !== 1 || typeof id !== 'string' || !/^[\da-f]{32}$/i.test(id) || /^0{31}[\da-f]$/i.test(id)) {
      issues?.push(name + '의 ' + binding + '에 실제 KV ID를 지정하세요.');
    } else {
      ids.push(id.toLowerCase());
    }
  }
  return ids;
}

/** Inspect both public release environments without accessing an account. */
export function configIssues(config, wranglerSchema, selectedEnvironment) {
  const issues = [];
  const checkedEnvironments = selectedEnvironment ? [selectedEnvironment] : environments;
  const ids = environments.flatMap((environment) =>
    reportIds(config, environment, checkedEnvironments.includes(environment) ? issues : undefined));
  if (new Set(ids).size !== ids.length) issues.push('운영 OAuth, 운영 앱, 평가 OAuth, 평가 앱에 서로 다른 KV를 연결하세요.');

  const names = environments.map((environment) => config.env?.[environment]?.name);
  if (names.some(name => !name) || new Set(names).size !== names.length) {
    issues.push('운영과 평가에 서로 다른 Worker 이름을 지정하세요.');
  }

  if (wranglerSchema?.definitions?.Observability?.properties?.redact_query_string?.type !== 'boolean') {
    issues.push('설치된 Wrangler에서 observability.redact_query_string 지원을 확인할 수 없습니다.');
  }
  for (const environment of checkedEnvironments) {
    const settings = config.env?.[environment];
    const vars = settings?.vars;
    if (vars?.AUTH_MODE !== 'oauth' || vars?.EVAL_MODE !== (environment === 'eval' ? '1' : '0')) {
      issues.push(environment + '의 AUTH_MODE 및 EVAL_MODE를 확인하세요.');
    }
    const observability = settings?.observability ?? config.observability;
    if (observability?.redact_query_string !== true) {
      issues.push(environment + '의 OAuth 콜백 쿼리 보호를 켜세요.');
    }
    for (const key of [...oauthSecrets, ...optionalProductionSecrets, 'EVAL_SECRET']) {
      if (Object.hasOwn(vars ?? {}, key) || Object.hasOwn(config.vars ?? {}, key)) {
        issues.push(environment + '의 ' + key + '는 vars 대신 Worker secret으로 등록하세요.');
      }
    }
  }
  return issues;
}

function checkSecrets(wranglerRoot, root, environment, issues) {
  const result = spawnSync(process.execPath, [
    resolve(wranglerRoot, 'bin/wrangler.js'), 'secret', 'list', '--env', environment, '--format', 'json',
  ], {
    cwd: root,
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG: 'log' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.status !== 0) {
    issues.push('Cloudflare에서 secret 이름을 조회할 수 없습니다. 로그인과 Worker 생성 상태를 확인하세요.');
    return;
  }

  let names;
  try {
    names = new Set(JSON.parse(result.stdout).map(({ name }) => name));
  } catch {
    issues.push('Wrangler의 secret 목록 응답을 읽을 수 없습니다.');
    return;
  }
  const required = environment === 'eval' ? [...oauthSecrets, 'EVAL_SECRET'] : oauthSecrets;
  for (const name of required) {
    if (!names.has(name)) issues.push('누락된 secret ' + name);
  }
  if (environment === 'production') {
    for (const name of optionalProductionSecrets) {
      if (!names.has(name)) console.info('선택 기능의 secret 미등록 ' + name);
    }
    if (names.has('EVAL_SECRET')) issues.push('운영 Worker에서 EVAL_SECRET을 제거하세요.');
  }
}

function main([environment, ...flags]) {
  if (!environments.includes(environment) || flags.length > 1 ||
      flags.some((flag) => !['--offline', '--kv-only'].includes(flag))) {
    console.error(usage);
    return 2;
  }
  const root = fileURLToPath(new URL('../../', import.meta.url));
  let issues, wranglerRoot;
  try {
    const require = createRequire(import.meta.url);
    wranglerRoot = dirname(require.resolve('wrangler/package.json'));
    const config = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync(resolve(root, 'wrangler.jsonc'), 'utf8'));
    if (config.error) throw new Error('Invalid configuration');
    const schema = JSON.parse(readFileSync(resolve(wranglerRoot, 'config-schema.json'), 'utf8'));
    issues = configIssues(config.config, schema, environment);
  } catch {
    console.error('wrangler.jsonc와 설치된 Wrangler 스키마를 읽을 수 없습니다.');
    return 1;
  }

  if (flags.length === 0) checkSecrets(wranglerRoot, root, environment, issues);
  if (issues.length) {
    for (const issue of issues) console.error(issue);
    return 1;
  }
  console.info(flags.length ? environment + ' 로컬 설정 확인 완료. Worker secret 이름은 별도 확인이 필요합니다.'
    : environment + ' 로컬 설정 및 필수 secret 이름 확인 완료');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
