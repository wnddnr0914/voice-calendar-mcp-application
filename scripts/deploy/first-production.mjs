import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import ts from 'typescript';
import { configIssues } from './check.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const worker = 'voice-calendar-mcp';
const origin = 'https://' + worker + '.voice-calendar-dev.workers.dev';
export const callback = origin + '/callback';
const keys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COOKIE_ENCRYPTION_KEY', 'TOKEN_ENC_KEY', 'ALLOWED_EMAILS'];
const wrangler = join(root, 'node_modules/wrangler');
const secretList = ['secret', 'list', '--format', 'json'];
class Stop extends Error {}
function requireOk(ok, message) {
  if (!ok) throw new Stop(message);
}

function parse(text) {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { return null; } // Never forward parser messages containing JSON fragments.
}

export function credentials(text, email) {
  const web = parse(text)?.web;
  requireOk(typeof web?.client_id === 'string' && /^[\w.-]+\.apps\.googleusercontent\.com$/.test(web.client_id)
    && typeof web.client_secret === 'string' && /^[\x21-\x7e]+$/.test(web.client_secret),
  'Google 웹 클라이언트 JSON의 client_id와 client_secret을 확인하세요.');
  requireOk(Array.isArray(web.redirect_uris) && web.redirect_uris.includes(callback),
    'Google 웹 클라이언트에 다음 URI를 등록한 뒤 JSON을 다시 다운로드하세요. ' + callback);
  const parts = email.split('@');
  requireOk(email.length <= 254 && parts.length === 2 && parts[0].length <= 64 &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/i.test(parts[0]) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(parts[1]),
  '허용할 Google 이메일 한 개를 정확히 입력하세요.');
  return { GOOGLE_CLIENT_ID: web.client_id, GOOGLE_CLIENT_SECRET: web.client_secret, ALLOWED_EMAILS: email };
}

function configuration() {
  const name = join(root, 'wrangler.jsonc');
  const { config, error } = ts.parseConfigFileTextToJson(name, readFileSync(name, 'utf8'));
  const schema = parse(readFileSync(join(wrangler, 'config-schema.json'), 'utf8'));
  requireOk(!error && config?.env?.production?.name === worker &&
    !configIssues(config, schema, 'production').length, '운영 설정 오류. node scripts/deploy/check.mjs production --offline 을 실행하세요.');
  return config.env.production.kv_namespaces;
}

function run(args) {
  const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_LOG_SANITIZE: 'true', WRANGLER_LOG: 'log', WRANGLER_HIDE_BANNER: 'true', NO_COLOR: '1' };
  for (const name of [...keys, 'WRANGLER_OUTPUT_FILE_PATH', 'WRANGLER_OUTPUT_FILE_DIRECTORY', 'NODE_DEBUG', 'DEBUG']) delete env[name];
  // No shell, no secret values in arguments, no forwarding of provider diagnostics.
  return spawnSync(process.execPath, [join(wrangler, 'bin/wrangler.js'), ...args, '--env', 'production'], {
    cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 180000, stdio: ['ignore','pipe','pipe'],
  });
}

export function checkNewWorker(call, bindings) {
  const kv = call(['kv', 'namespace', 'list']);
  const namespaces = parse(kv.stdout);
  requireOk(kv.status === 0 && Array.isArray(namespaces) && bindings.every(({binding, id}) =>
    namespaces.some(n => n.id === id && n.title === worker + '-' + binding)),
  '운영 KV 목록 대조 실패. Wrangler 로그인, 계정과 KV 설정을 확인하세요.');
  const result = call(secretList);
  if (result.status === 0) {
    const names = parse(result.stdout);
    if (Array.isArray(names) && names.length) throw new Stop('기존 Worker와 Secret이 있습니다. 키를 보존하기 위해 중단합니다.');
    throw new Stop('기존 Worker가 있습니다. 최초 배포를 중단합니다.');
  }
  // Wrangler 4.173.1 translates only Worker-not-found API errors to this diagnostic.
  const message = (result.stderr + ' ' + result.stdout).replace(/\s+/g, ' ');
  requireOk(result.status === 1 && !result.error &&
    message.includes('Worker "' + worker + '" (env: production) not found.') &&
    message.includes('If this is a new Worker, run'),
  'Worker 존재 여부를 확인할 수 없습니다. 로그인과 조회 권한을 확인하세요. 배포하지 않았습니다.');
}

export async function verify(call, request) {
  const result = call(secretList);
  const names = parse(result.stdout);
  if (result.status !== 0 || !Array.isArray(names) || !keys.every(k => names.some(s => s.name === k))
      || names.some(s => s.name === 'EVAL_SECRET')) return false;
  const health = await request('/health', 'GET');
  if (health.status !== 200) return false;
  const body = await health.json();
  return body.ok === true && body.name === worker && body.auth_mode === 'oauth' && body.eval_mode === '0' &&
    (await request('/mcp', 'GET')).status === 401 && (await request('/__eval/state', 'POST')).status === 404;
}

async function request(path, method) {
  return fetch(origin + path, { method, redirect: 'manual', signal: globalThis.AbortSignal.timeout(8000),
    ...(method === 'POST' ? { body: '{}', headers: {'Content-Type':'application/json'} } : {}) });
}

export async function deploy({ work, input, fixture, approve, call, config, postCheck }) {
  const bindings = config();
  if (!fixture) {
    checkNewWorker(call, bindings);
    if (await approve() !== 'DEPLOY') return '취소했습니다. 배포하지 않았습니다.';
  }
  // Recheck after interactive input before creating any new keys.
  if (!fixture) checkNewWorker(call, config());
  const file = join(work, 'secrets.json');
  try {
    const secrets = { ...input, COOKIE_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      TOKEN_ENC_KEY: randomBytes(32).toString('base64') };
    writeFileSync(file, JSON.stringify(secrets), { flag: 'wx', mode: 0o600 });
    const result = call(['deploy', ...(fixture ? ['--dry-run'] : []), '--secrets-file', file]);
    requireOk(result.status === 0, fixture ? '가짜 입력 빌드 실패' :
      '배포 결과 불명 또는 실패. 재시도 전에 Cloudflare에서 Worker 상태를 확인하세요.');
  } finally {
    rmSync(file, { force: true });
  }
  if (fixture) return '가짜 JSON과 임시 Secret 파일로 운영 dry-run 성공. 실제 배포 없음.';
  requireOk(await postCheck(), '배포 명령은 성공했지만 운영 검증 실패. 최초 배포를 반복하지 말고 배포 가이드를 확인하세요.');
  return '배포 및 운영 검증 성공. Claude 커넥터 주소 ' + origin + '/mcp';
}

async function main([mode, work]) {
  const fixture = mode === 'fixture';
  const path = process.env.VC_FIRST_OAUTH_PATH;
  delete process.env.VC_FIRST_OAUTH_PATH;
  requireOk((fixture || mode === 'interactive') && /^vc-first-[a-f0-9]{32}$/.test(basename(work)) &&
    realpathSync(work) === join(realpathSync(process.env.LOCALAPPDATA), basename(work)) &&
    !realpathSync(work).toLowerCase().startsWith(realpathSync(root).toLowerCase() + '\\'),
  'PowerShell 최초 배포 스크립트에서 실행하세요.');
  requireOk(fixture || (process.stdin.isTTY && process.stdout.isTTY), '대화형 PowerShell에서 직접 실행하세요.');
  const ui = fixture ? null : createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!fixture) requireOk(path?.toLowerCase().endsWith('.json'), 'OAuth JSON 파일을 선택하세요.');
    const text = fixture ? JSON.stringify({web:{client_id:'fixture.apps.googleusercontent.com',
      client_secret:'fixture-only', redirect_uris:[callback]}}) : readFileSync(path, 'utf8');
    const email = fixture ? 'fixture@example.invalid' : (await ui.question('허용할 Google 이메일 한 개를 입력하세요 > ')).trim();
    const input = credentials(text, email);
    console.log(fixture ? '로컬 모의 검사 중입니다.' : '운영 KV와 기존 Worker 및 Secret을 확인합니다.');
    const approve = () => ui.question(origin + ' 에 최초 배포하고 Secret 5개를 등록합니다. 승인하려면 DEPLOY 입력 > ');
    const postCheck = async () => {
      for (let i = 0; i < 5; i++) {
        if (i) await delay(4000);
        try { if (await verify(run, request)) return true; } catch { /* DNS propagation */ }
      }
      return false;
    };
    console.log(await deploy({ work, input, fixture, approve, call:run, config:configuration, postCheck }));
  } finally { ui?.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Stop ? error.message : '실행 오류. 입력 파일, 임시 폴더 권한과 설치 상태를 확인하세요.');
    process.exitCode = 1;
  });
}
