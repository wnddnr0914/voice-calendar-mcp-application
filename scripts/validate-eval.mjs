#!/usr/bin/env node
// 평가 데이터 검사 (소유: C0). 형식은 docs/decisions.md D-43.
//   npm run eval:validate            eval/utterances/*.csv 전부
//   npm run eval:validate -- 02      파일 이름에 02가 들어간 것만
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { ROOT } from './lib/wp.mjs';

const HEADER = ['id', 'category', 'now', 'utterance', 'expected_action', 'expected_start', 'expected_end', 'expected_extra', 'notes'];
const CATEGORIES = new Set(['relative', 'absolute', 'time', 'weekday_mismatch', 'asr_confusion', 'holiday_lunar', 'edit_delete', 'recurrence', 'correction', 'anchor', 'context', 'plain', 'travel']);
const ACTIONS = new Set(['create', 'create_recurring', 'create_anchor', 'create_lunar', 'update', 'delete', 'ask_weekday', 'ask_week_start', 'ask_same_weekday', 'ask_ampm', 'ask_target', 'ask_scope', 'ask_anchor', 'ask_time', 'block']);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+09:00$/;
const PREFIX = { '01': 'e1', '02': 'e2', '03': 'e3' };

const dir = join(ROOT, 'eval', 'utterances');
const filter = process.argv[2];
if (!existsSync(dir)) {
  console.log('eval/utterances가 아직 없습니다.');
  process.exit(0);
}
const files = readdirSync(dir).filter((f) => f.endsWith('.csv') && (!filter || f.includes(filter)));
const errors = [];
const ids = new Set();
const byCategory = {};
let total = 0;

for (const f of files) {
  const text = readFileSync(join(dir, f), "utf8").replace(/^\uFEFF/, "");
  const rows = parse(text, { columns: false, skip_empty_lines: true, relax_quotes: false });
  const [head, ...body] = rows;
  if (head.join(',') !== HEADER.join(',')) errors.push(`${f}: 머리줄이 다릅니다. 기대: ${HEADER.join(',')}`);
  const prefix = PREFIX[f.slice(0, 2)];
  body.forEach((cols, i) => {
    const at = `${f}:${i + 2}`;
    if (cols.length !== HEADER.length) return errors.push(`${at}: 열이 ${cols.length}개입니다(9개여야 함)`);
    const [id, category, now, utterance, action, start, end, extra] = cols;
    total++;
    byCategory[category] = (byCategory[category] ?? 0) + 1;
    if (ids.has(id)) errors.push(`${at}: id 중복 ${id}`);
    ids.add(id);
    if (prefix && !new RegExp(`^${prefix}-\\d{3}$`).test(id)) errors.push(`${at}: id는 ${prefix}-001 형식이어야 합니다`);
    if (!CATEGORIES.has(category)) errors.push(`${at}: 알 수 없는 category ${category}`);
    if (!ISO.test(now)) errors.push(`${at}: now 형식 오류 ${now}`);
    if (!utterance.trim()) errors.push(`${at}: utterance가 비었습니다`);
    if (!ACTIONS.has(action)) errors.push(`${at}: 알 수 없는 expected_action ${action}`);
    if (start && !ISO.test(start)) errors.push(`${at}: expected_start 형식 오류`);
    if (end && !ISO.test(end)) errors.push(`${at}: expected_end 형식 오류`);
    if (start && end && end <= start) errors.push(`${at}: expected_end가 start보다 늦어야 합니다`);
    if ((action.startsWith('create') || action === 'update') && !start) errors.push(`${at}: ${action}에는 expected_start가 필요합니다`);
    if (action === 'block' && start) errors.push(`${at}: block 행에는 expected_start를 비웁니다`);
    if (extra) {
      try {
        const x = JSON.parse(extra);
        if (action.startsWith('ask_') && start && !x.answer) errors.push(`${at}: 기대값이 있는 ask 행에는 expected_extra.answer가 필요합니다`);
        if (action === 'create_recurring' && !x.recurrence) errors.push(`${at}: create_recurring에는 expected_extra.recurrence가 필요합니다`);
      } catch {
        errors.push(`${at}: expected_extra가 JSON이 아닙니다`);
      }
    } else if (action.startsWith('ask_') && start) errors.push(`${at}: 기대값이 있는 ask 행에는 expected_extra.answer가 필요합니다`);
  });
}

console.log(`파일 ${files.length}개, 행 ${total}개`);
console.log(Object.entries(byCategory).map(([k, v]) => `  ${k}: ${v}`).join('\n'));
if (errors.length) {
  console.error(`\n오류 ${errors.length}개:\n  ${errors.slice(0, 50).join('\n  ')}`);
  process.exit(1);
}
console.log('형식 오류 없음');
