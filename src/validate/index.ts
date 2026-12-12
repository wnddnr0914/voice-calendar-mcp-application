/**
 * 검증 실행기 (소유: C0). 규칙은 rules/의 세 파일(V1~V3)에 있다.
 * - 규칙 하나는 코드 하나당 이슈를 최대 하나 낸다. 같은 코드가 여러 번 나오면 첫 번째만 남긴다.
 * - severity는 ISSUE_SEVERITY 값으로 고정한다(규칙이 다르게 넣어도 덮어쓴다).
 * - 이슈 순서는 ISSUE_CODES 순서다.
 */
import {
  ISSUE_CODES,
  ISSUE_SEVERITY,
  type Issue,
  type Rule,
  type ValidationContext,
  type ValidationResult,
} from '../contracts';
import { contextRules } from './rules/context';
import { dateRules } from './rules/date';
import { targetRules } from './rules/target';

export const ALL_RULES: readonly Rule[] = [...dateRules, ...targetRules, ...contextRules];

const ORDER = new Map<string, number>(ISSUE_CODES.map((c, i) => [c, i]));

export function runRules(rules: readonly Rule[], ctx: ValidationContext): ValidationResult {
  const seen = new Set<string>();
  const issues: Issue[] = [];
  for (const rule of rules) {
    for (const issue of rule(ctx)) {
      if (seen.has(issue.code)) continue;
      seen.add(issue.code);
      issues.push({ ...issue, severity: ISSUE_SEVERITY[issue.code] });
    }
  }
  issues.sort((a, b) => (ORDER.get(a.code) ?? 0) - (ORDER.get(b.code) ?? 0));
  const status = issues.some((i) => i.severity === 'block')
    ? 'blocked'
    : issues.some((i) => i.severity === 'warn')
      ? 'warn'
      : 'ok';
  return { status, issues };
}

export function validate(ctx: ValidationContext): ValidationResult {
  return runRules(ALL_RULES, ctx);
}
