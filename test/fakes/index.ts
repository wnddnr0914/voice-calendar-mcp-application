import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_RULES, type Clock, type Deps, type HistoryEntry, type HistoryStore, type Holiday,
  type HolidayPort, type KvStore, type LogEntry, type LunarPort, type PendingAction, type Rules,
  type RulesState, type RulesStore, type TokenStore, type TravelFixture, type TravelMode, type TravelPort,
  type TravelResult } from '../../src/contracts';
import { MemoryCalendar } from './calendar';
export { MemoryCalendar };
export * from './contracts/ports.contract';

export class FixedClock implements Clock {
  constructor(private value = '2026-12-12T15:00:00+09:00') {}
  now() { return this.value; }
  set(value: string) { this.value = value; }
  advance(minutes: number) {
    this.value = new Date(Date.parse(this.value) + (minutes + 540) * 60000).toISOString().slice(0, 19) + '+09:00';
  }
}

export class MemoryKv implements KvStore {
  private data = new Map<string, { value: string; until: number }>();
  constructor(private clock: Clock = new FixedClock()) {}
  async get(key: string) {
    const entry = this.data.get(key);
    if (entry && entry.until > Date.parse(this.clock.now())) return entry.value;
    this.data.delete(key);
    return null;
  }
  async put(key: string, value: string, opts?: { expirationTtl?: number }) {
    this.data.set(key, { value, until: Date.parse(this.clock.now()) + (opts?.expirationTtl ?? Infinity) * 1000 });
  }
  async delete(key: string) { this.data.delete(key); }
}

export class FakeHolidays implements HolidayPort {
  constructor(private list: Holiday[] = [], private opts = { failed: false }) {}
  async between(from: string, to: string) {
    return { holidays: this.list.filter(h => h.date >= from && h.date <= to), failed: this.opts.failed };
  }
}
export class FakeLunar implements LunarPort {
  constructor(private table: Record<string, string> = {}, readonly maxYear = 2050) {}
  toSolar(y: number, m: number, d: number, leap: boolean) {
    return y > this.maxYear ? null : this.table[[y,m,d].join('-') + (leap ? '-leap' : '')] ?? null;
  }
  toLunar(date: string) {
    const key = Object.keys(this.table).find(k => this.table[k] === date);
    if (!key) return null;
    const [y,m,d,l] = key.split('-');
    return Number(y) > this.maxYear ? null : { year: Number(y), month: Number(m), day: Number(d), leap: !!l };
  }
}
export class FakeTravel implements TravelPort {
  constructor(private table: TravelFixture[] = []) {}
  async estimate(from: string, to: string, mode: TravelMode): Promise<TravelResult> {
    const found = this.table.find(t => t.from === from && t.to === to && t.mode === mode);
    return found ? { ok: true, minutes: found.minutes, from_name: from, to_name: to, mode }
      : { ok: false, reason: 'no_place' };
  }
}
export class MemoryTokens implements TokenStore {
  private data = new Map<string, { action: PendingAction; user: string; at: number }>();
  constructor(private clock: Clock, private userId = 'u_dev') {}
  async issue(action: PendingAction) {
    const token = 'ct_' + Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    this.data.set(token, { action: structuredClone(action), user: this.userId, at: Date.parse(this.clock.now()) });
    return { token, expires_in_sec: 300 };
  }
  async consume(token: string): ReturnType<TokenStore['consume']> {
    const entry = this.data.get(token);
    this.data.delete(token);
    if (!entry) return { ok: false, reason: 'not_found' };
    if (Date.parse(this.clock.now()) > entry.at + 300000) return { ok: false, reason: 'expired' };
    if (entry.user !== this.userId) return { ok: false, reason: 'tampered' };
    return { ok: true, action: entry.action };
  }
}
export class MemoryHistory implements HistoryStore {
  private entries: HistoryEntry[] = [];
  constructor(private clock: Clock) {}
  private trim() {
    this.entries = this.entries.filter(e => Date.parse(e.at) >= Date.parse(this.clock.now()) - 30 * 86400000).slice(0,20);
  }
  async push(e: HistoryEntry) { this.entries.unshift(structuredClone(e)); this.trim(); }
  async popLast() { this.trim(); return this.entries.shift() ?? null; }
  async peekLast() { this.trim(); return structuredClone(this.entries[0] ?? null); }
}
export class MemoryRules implements RulesStore {
  private state: RulesState;
  constructor(initial?: Partial<Rules>) {
    this.state = { rules: structuredClone({ ...DEFAULT_RULES, ...initial }), configured: !!initial,
      explicit: Object.keys(initial ?? {}) as (keyof Rules)[] };
  }
  async get() { return structuredClone(this.state); }
  async patch(p: Partial<Rules>) {
    const { rules, explicit } = this.state;
    const keys = Object.keys(p) as (keyof Rules)[];
    const changed = keys.filter(k => !isDeepStrictEqual(p[k], rules[k]));
    const before = Object.fromEntries(changed.map(k => [k, rules[k]]));
    this.state = { configured: true, rules: { ...rules, ...structuredClone(p) }, explicit: [...new Set([...explicit,...keys])] };
    return { changed, before };
  }
}

/** 모든 메모리 포트가 같은 시계를 사용하며 필요한 의존성만 교체할 수 있다. */
export function makeDeps<T extends Partial<Deps> = Record<never, never>>(overrides?: T) {
  const logs: LogEntry[] = [];
  const clock = new FixedClock();
  const source = overrides?.clock ?? clock;
  const defaults = {
    clock, calendar: new MemoryCalendar(), holidays: new FakeHolidays(), lunar: new FakeLunar(),
    travel: new FakeTravel(), tokens: new MemoryTokens(source), history: new MemoryHistory(source),
    rules: new MemoryRules(), eval_mode: false, log: (entry: LogEntry) => { logs.push(entry); },
  };
  const deps: Deps = { ...defaults, ...overrides };
  const ports = { ...defaults, ...overrides } as Omit<typeof defaults, keyof T> & T;
  return { ...ports, deps, logs };
}
