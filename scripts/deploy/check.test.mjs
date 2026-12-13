import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configIssues } from './check.mjs';

const schema = { definitions: { Observability: { properties: { redact_query_string: { type: 'boolean' } } } } };
const entry = (binding, letter) => ({ binding, id: letter.repeat(32) });
function sample() {
  return {
    observability: { redact_query_string: true },
    env: {
      production: {
        name: 'worker-production', vars: { AUTH_MODE: 'oauth', EVAL_MODE: '0' },
        kv_namespaces: [entry('OAUTH_KV', 'a'), entry('KV', 'b')],
      },
      eval: {
        name: 'worker-evaluation', vars: { AUTH_MODE: 'oauth', EVAL_MODE: '1' },
        kv_namespaces: [entry('OAUTH_KV', 'c'), entry('KV', 'd')],
      },
    },
  };
}
test('accepts safe separate environments', () => {
  assert.deepEqual(configIssues(sample(), schema), []);
});
test('reports placeholders and cross-environment conflicts', () => {
  const config = sample();
  config.env.production.kv_namespaces[0].id = '0'.repeat(31) + '1';
  config.env.eval.kv_namespaces[1].id = 'B'.repeat(32);
  const issues = configIssues(config, schema);
  assert.ok(issues.some((issue) => issue.includes('production의 OAUTH_KV')));
  assert.ok(issues.some((issue) => issue.includes('서로 다른 KV')));
});
test('checks effective redaction and validates production authentication', () => {
  const config = sample();
  config.env.eval.observability = { enabled: true };
  config.env.production.vars.AUTH_MODE = 'none';
  config.env.production.vars.GOOGLE_CLIENT_SECRET = 'synthetic-secret';
  const issues = configIssues(config, {});
  assert.ok(issues.some((issue) => issue.includes('Wrangler')));
  assert.ok(issues.some((issue) => issue.includes('eval의 OAuth')));
  assert.ok(issues.some((issue) => issue.includes('production의 AUTH_MODE')));
  assert.ok(issues.some((issue) => issue.includes('GOOGLE_CLIENT_SECRET')));
  assert.equal(issues.join('').includes('synthetic-secret'), false);
});

test('evaluation placeholders do not obstruct a production-only release', () => {
  const config = sample();
  config.env.eval.kv_namespaces[0].id = '0'.repeat(31) + '3';
  config.env.eval.kv_namespaces[1].id = '0'.repeat(31) + '4';
  assert.deepEqual(configIssues(config, schema, 'production'), []);
  assert.equal(configIssues(config, schema, 'eval').length, 2);
});
