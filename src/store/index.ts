import {
  DEFAULT_RULES, type Clock, type HistoryEntry, type HistoryStore, type KvStore,
  type PendingAction, type Rules, type RulesState, type RulesStore, type TokenStore,
} from '../contracts';

const tokenTTL = 300;
const historyTTL = 30 * 86400;

// 배열 순서를 유지하고 객체의 키만 재귀적으로 정렬한다.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

async function hash(action: PendingAction) {
  const bytes = new TextEncoder().encode(canonical(action));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

/** 사용자와 요청 내용을 묶어 5분 동안 유효한 확인 토큰을 발급한다. */
export function createTokenStore(kv: KvStore, clock: Clock, userId: string): TokenStore {
  return {
    async issue(action) {
      const random = crypto.getRandomValues(new Uint8Array(16));
      const token = 'ct_' + btoa(String.fromCharCode(...random))
        .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const record = { action, hash: await hash(action), user_id: userId, issued_at: clock.now() };
      await kv.put('tok:' + token, JSON.stringify(record), { expirationTtl: tokenTTL });
      return { token, expires_in_sec: tokenTTL };
    },
    async consume(token) {
      const key = 'tok:' + token;
      const raw = await kv.get(key);
      if (raw === null) return { ok: false, reason: 'not_found' };
      const invalid = { ok: false, reason: 'tampered' } as const;
      let record;
      try {
        record = JSON.parse(raw);
      } catch {
        return invalid;
      }
      if (record?.user_id !== userId) return invalid;
      await kv.delete(key);
      const issued = Date.parse(record.issued_at);
      if (!Number.isFinite(issued) || !record.action) return invalid;
      if (issued + tokenTTL * 1000 <= Date.parse(clock.now())) return { ok: false, reason: 'expired' };
      if (record.hash !== await hash(record.action)) return invalid;
      return { ok: true, action: record.action };
    },
  };
}

/** 사용자별로 최근 30일 이내의 실행 기록을 최대 20건 보관한다. */
export function createHistoryStore(kv: KvStore, userId: string, clock: Clock): HistoryStore {
  const key = 'hist:' + userId;
  async function read() {
    const entries: HistoryEntry[] = JSON.parse(await kv.get(key) ?? '[]');
    const cutoff = Date.parse(clock.now()) - historyTTL * 1000;
    return entries.filter(e => Date.parse(e.at) >= cutoff);
  }
  function save(entries: HistoryEntry[]) {
    return kv.put(key, JSON.stringify(entries.slice(0, 20)), { expirationTtl: historyTTL });
  }
  return {
    async push(entry) {
      const entries = await read();
      if (Date.parse(entry.at) >= Date.parse(clock.now()) - historyTTL * 1000) entries.unshift(entry);
      await save(entries);
    },
    async popLast() {
      const entries = await read();
      const last = entries.shift();
      if (last) await save(entries);
      return last ?? null;
    },
    async peekLast() {
      return (await read())[0] ?? null;
    },
  };
}

/** 기본 규칙에 사용자 설정을 합치고 변경 전 값과 명시한 키를 기록한다. */
export function createRulesStore(kv: KvStore, userId: string): RulesStore {
  const key = 'rules:' + userId;
  async function get(): Promise<RulesState> {
    const saved: Partial<RulesState> = JSON.parse(await kv.get(key) ?? '{}');
    return {
      rules: { ...structuredClone(DEFAULT_RULES), ...saved.rules },
      configured: saved.configured ?? false, explicit: saved.explicit ?? [],
    };
  }
  return {
    get,
    async patch(p) {
      const { rules, explicit } = await get();
      const keys = Object.keys(p) as (keyof Rules)[];
      const changed = keys.filter(k => canonical(rules[k]) !== canonical(p[k]));
      const before = Object.fromEntries(changed.map(k => [k, rules[k]]));
      await kv.put(key, JSON.stringify({
        rules: { ...rules, ...p }, configured: true, explicit: [...new Set([...explicit, ...keys])],
      }));
      return { changed, before };
    },
  };
}
