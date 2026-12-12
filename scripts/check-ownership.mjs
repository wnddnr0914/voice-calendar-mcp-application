#!/usr/bin/env node
// 소유권 검사 (소유: C0, D-41)
//   npm run check:ownership -- <WP-ID> [--base <ref>]
//   WP-ID를 주지 않으면 브랜치 이름(wp/<ID>-...)이나 GITHUB_HEAD_REF에서 찾는다. 못 찾으면 검사를 건너뛴다.
// base(기본 origin/main)와 HEAD 사이에 바뀐 파일과, 커밋하지 않은 변경 파일이 모두 그 WP의 owns에 들어가는지 본다.
import { execSync } from 'node:child_process';
import { loadWp, ownerOf } from './lib/wp.mjs';

const args = process.argv.slice(2);
const baseIdx = args.indexOf('--base');
const base = baseIdx >= 0 ? args[baseIdx + 1] : 'origin/main';
const sh = (c) => execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

let id = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--base');
if (!id) {
  const branch = process.env.GITHUB_HEAD_REF || (() => { try { return sh('git rev-parse --abbrev-ref HEAD'); } catch { return ''; } })();
  id = /^wp\/([A-Z]\d)/.exec(branch)?.[1];
  if (!id) {
    console.log(`WP 브랜치가 아니므로 소유권 검사를 건너뜁니다 (${branch || '알 수 없음'}).`);
    process.exit(0);
  }
}

const { packages } = loadWp();
const wp = packages.find((p) => p.id === id);
if (!wp) {
  console.error(`WP를 찾을 수 없습니다: ${id}`);
  process.exit(1);
}

let files = [];
try {
  files = sh(`git diff --name-only ${base}...HEAD`).split('\n');
} catch {
  console.warn(`${base}와 비교할 수 없어 커밋하지 않은 변경만 검사합니다.`);
}
try {
  files.push(...sh('git diff --name-only HEAD').split('\n'), ...sh('git ls-files --others --exclude-standard').split('\n'));
} catch {
  /* git 저장소가 아니면 무시 */
}
files = [...new Set(files.filter(Boolean).map((f) => f.replace(/\\/g, '/')))];

const violations = [];
for (const f of files) {
  const owners = ownerOf(f, packages);
  if (!owners.includes(id)) violations.push(`${f}  (소유: ${owners.join(', ') || '없음'})`);
}

if (violations.length) {
  console.error(`WP ${id}가 소유하지 않은 파일을 바꿨습니다:\n  ${violations.join('\n  ')}`);
  console.error('\n소유 경로 밖의 변경이 꼭 필요하면 PR 설명의 "계약 변경 요청" 칸에 적고 되돌리세요 (CLAUDE.md).');
  process.exit(1);
}
console.log(`WP ${id}: 바뀐 파일 ${files.length}개가 모두 소유 경로 안에 있습니다.`);
