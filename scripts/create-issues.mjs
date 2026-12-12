#!/usr/bin/env node
// WP마다 GitHub 이슈를 만든다 (소유: C0). 기본은 미리보기만 한다.
//   GITHUB_TOKEN=<repo 권한 토큰> node scripts/create-issues.mjs <owner/repo> [--apply]
// 같은 제목의 이슈가 이미 있으면 건너뛴다. 라벨 wave-N, wp, ai/human을 붙인다(없으면 만든다).
import { loadWp, specPath } from './lib/wp.mjs';

const [repo, flag] = process.argv.slice(2);
const apply = flag === '--apply';
if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
  console.error('사용법: GITHUB_TOKEN=... node scripts/create-issues.mjs <owner/repo> [--apply]');
  process.exit(1);
}
const token = process.env.GITHUB_TOKEN;
if (apply && !token) {
  console.error('--apply에는 GITHUB_TOKEN이 필요합니다.');
  process.exit(1);
}

const api = async (path, init = {}) => {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'voice-calendar-wp-script',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!res.ok && res.status !== 422) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};

const { packages, waves } = loadWp();
const title = (p) => `[${p.id}] ${p.title}`;
const body = (p) =>
  [
    `**웨이브 ${p.wave} · ${waves.find((w) => w.id === p.wave)?.name}** · ${p.assignee === 'human' ? '사람 작업' : 'AI 작업'} · 크기 ${p.size}`,
    '',
    p.summary,
    '',
    `- 명세: [${specPath(p.id)}](../blob/main/${specPath(p.id)})`,
    `- 선행: ${p.deps.length ? p.deps.join(', ') : '없음'}${p.soft_deps ? ` (측정에는 ${p.soft_deps.join(', ')})` : ''}`,
    `- 관문: ${p.gate ?? '없음'}`,
    `- 수정 가능 경로: ${p.owns.map((o) => '`' + o + '`').join(', ')}`,
    '',
    `에이전트에게는 \`npm run wp:show -- ${p.id}\`가 출력하는 작업 카드를 준다.`,
  ].join('\n');

const existing = new Set();
if (token) {
  for (let page = 1; ; page++) {
    const list = await api(`/issues?state=all&per_page=100&page=${page}`);
    list.forEach((i) => existing.add(i.title));
    if (list.length < 100) break;
  }
}

if (apply) {
  const labels = new Set(['wp', 'ai', 'human', ...waves.map((w) => `wave-${w.id}`)]);
  for (const name of labels) await api('/labels', { method: 'POST', body: JSON.stringify({ name }) });
}

for (const p of packages) {
  const t = title(p);
  if (existing.has(t)) {
    console.log(`건너뜀(이미 있음): ${t}`);
    continue;
  }
  if (!apply) {
    console.log(`만들 예정: ${t}`);
    continue;
  }
  const labels = ['wp', `wave-${p.wave}`, p.assignee === 'human' ? 'human' : 'ai'];
  const issue = await api('/issues', { method: 'POST', body: JSON.stringify({ title: t, body: body(p), labels }) });
  if (p.status === 'done') await api(`/issues/${issue.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
  console.log(`만듦: #${issue.number} ${t}`);
}
if (!apply) console.log('\n미리보기입니다. 실제로 만들려면 --apply를 붙이세요.');
