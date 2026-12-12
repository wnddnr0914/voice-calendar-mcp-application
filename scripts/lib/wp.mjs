// WP 목록(docs/wp/wp.json) 읽기와 경로 glob 매칭. 의존성 없는 Node 스크립트용 (소유: C0)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadWp() {
  return JSON.parse(readFileSync(join(ROOT, 'docs', 'wp', 'wp.json'), 'utf8'));
}

/** glob → RegExp. '**'는 여러 단계, '*'는 '/'를 넘지 않는 한 단계 */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if ('.+?^${}()|[]\\'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$');
}

export function ownerOf(file, packages) {
  return packages.filter((p) => p.owns.some((g) => globToRegExp(g).test(file))).map((p) => p.id);
}

export function specPath(id) {
  return `docs/wp/${id}.md`;
}
