#!/usr/bin/env node
// 작업 단위 조회 (소유: C0)
//   npm run wp:list            전체 목록
//   npm run wp:ready           지금 시작할 수 있는 WP(선행이 모두 done)
//   npm run wp:show -- P3      명세 경로와 에이전트용 작업 카드
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadWp, specPath } from './lib/wp.mjs';

const { packages, waves } = loadWp();
const byId = new Map(packages.map((p) => [p.id, p]));
const [cmd = 'list', arg] = process.argv.slice(2);

const isReady = (p) => p.status === 'todo' && p.deps.every((d) => byId.get(d)?.status === 'done');
const row = (p) =>
  `${p.id.padEnd(3)} W${p.wave} ${p.status.padEnd(11)} ${p.assignee === 'human' ? '사람' : 'AI  '} ${p.size}  ${p.title}` +
  (p.deps.length ? `  ← ${p.deps.join(', ')}` : '');

if (cmd === 'list') {
  for (const w of waves) {
    console.log(`\n웨이브 ${w.id} · ${w.name}`);
    for (const p of packages.filter((x) => x.wave === w.id)) console.log('  ' + row(p));
  }
} else if (cmd === 'ready') {
  const ready = packages.filter(isReady);
  console.log(ready.length ? ready.map(row).join('\n') : '지금 시작할 수 있는 WP가 없습니다.');
} else if (cmd === 'show') {
  const p = byId.get(arg);
  if (!p) {
    console.error(`WP를 찾을 수 없습니다: ${arg}`);
    process.exit(1);
  }
  const spec = specPath(p.id);
  console.log(row(p));
  console.log(`명세: ${spec}${existsSync(join(ROOT, spec)) ? '' : ' (없음)'}`);
  console.log(`수정 가능 경로:\n  ${p.owns.join('\n  ')}`);
  console.log(`\n── 에이전트에게 줄 작업 카드 ──\n`);
  console.log(
    [
      `너는 voice-calendar 저장소의 WP ${p.id}(${p.title}) 담당이다.`,
      `먼저 CLAUDE.md, ${spec}, docs/decisions.md를 읽어라.`,
      `수정 가능 경로는 ${spec}의 '소유 경로'뿐이다. 나머지는 읽기만 한다.`,
      `선행 WP: ${p.deps.join(', ') || '없음'}. 병합 전이면 test/fakes 또는 계약 스텁으로 작업한다.`,
      `브랜치 wp/${p.id}-<짧은-이름>에서 작업하고, 'npm run check'와 'npm run check:ownership -- ${p.id}'가 통과하면 PR 하나로 제출한다.`,
    ].join('\n'),
  );
  if (existsSync(join(ROOT, spec))) {
    const head = readFileSync(join(ROOT, spec), 'utf8').split('\n').slice(0, 3).join('\n');
    console.log(`\n${head}`);
  }
} else {
  console.error('사용법: node scripts/wp.mjs list | ready | show <ID>');
  process.exit(1);
}
