// P7 표 기반 테스트: eval/utterances/*.csv 전체로 해석기 단독 정확도(D-44)를 잰다.
// 파일이 없으면(E1~E3 병합 전) 건너뛴다. 관문 측정: PARSE_ACCURACY_MIN=0.95 npx vitest run test/parse/parse.table.test.ts
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Candidate } from '../../src/contracts';
import { createLunar } from '../../src/kr/lunar';
import { parse } from '../../src/parse';

interface Row {
  id: string;
  category: string;
  now: string;
  utterance: string;
  expected_action: string;
  expected_start: string;
}

const DIR = join(process.cwd(), 'eval', 'utterances');
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.csv')).sort() : [];

/** A3가 병합되어 실제 음력 변환(createLunar)을 쓴다 */
const lunar = createLunar();

/** D-44 해석기 단독 정확도 판정. 대상이 아니면 null */
function judge(row: Row, cands: Candidate[]): boolean | null {
  if (row.expected_action === 'ask_week_start' || row.expected_action === 'ask_same_weekday') return cands.length >= 2;
  const target = row.expected_action.startsWith('create') || row.expected_action === 'update';
  if (!target || !row.expected_start) return null;
  // D-44 문자 그대로: 역산(create_anchor)도 대상이다. 해석기는 기준 일정을 모르므로 날짜 없는 후보만 낸다
  if (cands.length !== 1) return false;
  const c = cands[0] as Candidate;
  const [date, rest = ''] = row.expected_start.split('T');
  if (c.date !== date) return false;
  const time = rest.slice(0, 5);
  // 원문에 시각이 있으면(해석기가 시각을 냈거나 기대가 종일이 아니면) 시각도 맞아야 한다
  if (c.time !== undefined || (time && time !== '00:00')) return c.time === time;
  return true;
}

const describeTable = files.length > 0 ? describe : describe.skip;

describeTable('해석기 단독 정확도 (eval/utterances)', () => {
  it('전체·카테고리별 정확도', () => {
    const rows: Row[] = files.flatMap(
      (f) => parseCsv(readFileSync(join(DIR, f), 'utf8'), { columns: true, skip_empty_lines: true, bom: true }) as Row[],
    );
    const byCat = new Map<string, { ok: number; total: number }>();
    const failures: string[] = [];
    for (const row of rows) {
      const cands = parse(row.utterance, { now: row.now, rules: { ...DEFAULT_RULES }, explicit: [], lunar });
      const ok = judge(row, cands);
      if (ok === null) continue;
      const s = byCat.get(row.category) ?? { ok: 0, total: 0 };
      s.total++;
      if (ok) s.ok++;
      else failures.push(`${row.id}, 기대 ${row.expected_action} ${row.expected_start}, 실제 ${JSON.stringify(cands.map((c) => [c.date, c.time]))}`);
      byCat.set(row.category, s);
    }
    const total = [...byCat.values()].reduce((a, s) => ({ ok: a.ok + s.ok, total: a.total + s.total }), { ok: 0, total: 0 });
    const accuracy = total.total ? total.ok / total.total : 1;
    // 참고: 역산 행은 T3가 기준 일정으로 날짜를 채운 뒤 비교하므로(D-03) 뺀 값도 함께 적는다
    const anchor = byCat.get('anchor') ?? { ok: 0, total: 0 };
    const anchorRows = rows.filter((r) => r.expected_action === 'create_anchor' && r.expected_start).length;
    const exOk = total.ok - Math.min(anchor.ok, anchorRows);
    const exTotal = total.total - anchorRows;
    // eslint 규칙(no-console)은 src에만 걸린다. 측정 결과 출력은 명세 요구사항이다
    console.log(
      [...byCat.entries()].map(([cat, s]) => `${cat}: ${s.ok}/${s.total}`).join('\n') +
        `\n전체(D-44): ${total.ok}/${total.total} (${(accuracy * 100).toFixed(1)}%)` +
        `\n참고(역산 ${anchorRows}행 제외): ${exOk}/${exTotal} (${((exOk / exTotal) * 100).toFixed(1)}%)`,
    );
    if (failures.length) console.log(`실패 행 (id, 기대, 실제 후보)\n${failures.join('\n')}`);
    expect(accuracy).toBeGreaterThanOrEqual(Number(process.env.PARSE_ACCURACY_MIN ?? 0));
  });
});

if (files.length === 0) {
  describe('해석기 단독 정확도 (eval/utterances)', () => {
    it.skip('평가 CSV가 없어 건너뜀(E1~E3 병합 후 측정)', () => {});
  });
}
