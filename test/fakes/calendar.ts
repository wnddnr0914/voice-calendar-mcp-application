import { RRule } from 'rrule';
import { ToolFailure, type CalEvent, type CalendarPort, type CalendarWrite, type ListQuery } from '../../src/contracts';

const wall = (iso: string) => new Date(iso.slice(0, 19) + 'Z');
const kst = (date: Date) => date.toISOString().slice(0, 19) + '+09:00';
const stamp = (iso: string) => iso.slice(0, 19).replace(/[-:]/g, '');

function expand(master: CalEvent, from: string, to: string) {
  const [line, ...exclusions] = master.rrule!;
  const rule = new RRule({
    ...RRule.parseString(line!.replace(/UNTIL=(\d{8})(?:T145959Z)?/, 'UNTIL=$1T235959Z')),
    dtstart: wall(master.start),
  });
  const skip = new Set(exclusions.flatMap(x => x.split(':')[1]!.split(',').map(d => d.slice(0, 8))));
  const length = Date.parse(master.end) - Date.parse(master.start);
  return rule.between(new Date(wall(from).getTime() - length), wall(to), true).flatMap(date => {
    const start = kst(date);
    if (skip.has(stamp(start).slice(0, 8))) return [];
    return [{ ...master, id: master.id + '_' + stamp(start), recurring_event_id: master.id,
      start, end: kst(new Date(date.getTime() + length)), rrule: undefined }];
  });
}

/** 시리즈 원본과 회차별 취소·예외를 분리해 보관한다. */
export class MemoryCalendar implements CalendarPort {
  private originals = new Map<string, CalEvent>();
  private changes = new Map<string, CalEvent | null>();
  private next = 1;

  constructor(seed: CalEvent[] = []) {
    for (const event of seed) this.originals.set(event.id, structuredClone(event));
  }
  all() { return structuredClone([...this.originals.values()]); }
  snapshot() {
    return { originals: this.all(), changes: structuredClone([...this.changes.entries()]) };
  }
  async list(q: ListQuery) {
    const events = this.all().flatMap(e => e.rrule?.length
      ? expand(e, q.from, q.to).filter(item => !this.changes.has(item.id)) : [e]);
    for (const change of this.changes.values()) if (change) events.push(structuredClone(change));
    return events.filter(e => e.start < q.to && e.end > q.from && e.title.includes(q.query ?? ''))
      .sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start))
      .slice(0, q.max ?? 250);
  }
  async get(id: string): Promise<CalEvent | null> {
    if (this.changes.has(id)) return structuredClone(this.changes.get(id)!);
    if (this.originals.has(id)) return structuredClone(this.originals.get(id)!);
    const match = /^(.+)_(\d{4})(\d\d)(\d\d)T\d{6}$/.exec(id);
    const master = match && this.originals.get(match[1]!);
    if (!match || !master?.rrule?.length) return null;
    const day = match.slice(2, 5).join('-');
    return structuredClone(expand(master, day + 'T00:00:00+09:00', day + 'T23:59:59+09:00')
      .find(e => e.id === id) ?? null);
  }
  async insert(w: CalendarWrite) {
    while (this.originals.has('ev_' + this.next)) this.next++;
    const event: CalEvent = { ...structuredClone(w), id: 'ev_' + this.next++, all_day: !!w.all_day,
      event_type: 'default', untrusted: true };
    this.originals.set(event.id, event);
    return structuredClone(event);
  }
  async update(id: string, w: Partial<CalendarWrite>) {
    const before = await this.get(id);
    if (!before) throw new ToolFailure('E_CALENDAR');
    const after = { ...before, ...structuredClone(w) };
    (before.recurring_event_id ? this.changes : this.originals).set(id, structuredClone(after));
    return { before, after };
  }
  async remove(id: string) {
    const before = await this.get(id);
    if (!before) throw new ToolFailure('E_CALENDAR');
    if (before.recurring_event_id) this.changes.set(id, null);
    else {
      this.originals.delete(id);
      for (const key of this.changes.keys()) if (key.startsWith(id + '_')) this.changes.delete(key);
    }
    return { before };
  }
  async restore(before: CalEvent[], removeIds: string[] = []) {
    for (const id of removeIds) if (await this.get(id)) await this.remove(id);
    const restored_ids: string[] = [];
    for (const event of before) {
      const { id, recurring_event_id } = event;
      if (recurring_event_id) {
        this.changes.delete(id);
        if (JSON.stringify(await this.get(id)) !== JSON.stringify(event)) this.changes.set(id, structuredClone(event));
      } else if (this.originals.has(id)) this.originals.set(id, structuredClone(event));
      else {
        restored_ids.push((await this.insert(event)).id);
        continue;
      }
      restored_ids.push(id);
    }
    return { restored_ids };
  }
}
