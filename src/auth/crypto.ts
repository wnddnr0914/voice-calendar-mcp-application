import type { AuthRequest } from '@cloudflare/workers-oauth-provider';
import { ToolFailure } from '../contracts';

const utf8 = new TextEncoder();
const decode = new TextDecoder();

function base64(bytes: Uint8Array) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function url64(bytes: Uint8Array) {
  return base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function bytes(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
}

async function digest(text: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text)));
}

/** 이메일을 정규화한 뒤 KV 키와 세션에서 사용할 식별자를 만든다. */
export async function userIdFromEmail(email: string) {
  const hash = await digest(email.trim().toLowerCase());
  return 'u_' + Array.from(hash.slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}

function signingKey(secret: string) {
  return crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify']);
}

/** 요청과 브라우저 쿠키의 해시를 서명하여 로그인한 브라우저로 콜백을 제한한다. */
export async function issueState(request: AuthRequest, origin: string, secret: string) {
  const nonce = url64(crypto.getRandomValues(new Uint8Array(32)));
  const payload = url64(utf8.encode(JSON.stringify({
    request, origin, browser: url64(await digest(nonce)), until: Date.now() + 600_000,
  })));
  const sig = await crypto.subtle.sign('HMAC', await signingKey(secret), utf8.encode(payload));
  return { state: payload + '.' + url64(new Uint8Array(sig)), nonce };
}

/** 서명이 유효한 같은 출처·브라우저의 10분 이내 요청만 복원한다. */
export async function verifyState(state: string, nonce: string, origin: string, secret: string): Promise<AuthRequest | null> {
  if (!nonce || !/^[\w-]+\.[\w-]{43}$/.test(state)) return null;
  try {
    const [payload, signature] = state.split('.') as [string, string];
    const sig = bytes(signature);
    if (url64(sig) !== signature ||
        !await crypto.subtle.verify('HMAC', await signingKey(secret), sig, utf8.encode(payload))) return null;
    const data = JSON.parse(decode.decode(bytes(payload)));
    if (data.origin !== origin || data.until <= Date.now() || data.browser !== url64(await digest(nonce))) return null;
    return data.request;
  } catch {
    return null;
  }
}

function cipherKey(secret?: string) {
  if (!secret) throw new ToolFailure('E_AUTH');
  const raw = bytes(secret);
  if (raw.length !== 32) throw new ToolFailure('E_AUTH');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** 사용자 ID를 추가 인증 데이터로 묶고 매번 새 IV로 암호화한다. */
export async function seal(secret: string | undefined, uid: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(uid) },
    await cipherKey(secret), utf8.encode(text));
  return base64(iv) + '.' + base64(new Uint8Array(result));
}

/** IV와 암호문을 분리하고 인증에 성공한 값만 반환한다. */
export async function openToken(secret: string | undefined, uid: string, value: string) {
  const [iv, ciphertext, extra] = value.split('.');
  if (!iv || !ciphertext || extra !== undefined || bytes(iv).length !== 12) throw new ToolFailure('E_AUTH');
  return decode.decode(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bytes(iv), additionalData: utf8.encode(uid),
  }, await cipherKey(secret), bytes(ciphertext)));
}
