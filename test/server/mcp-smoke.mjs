// npm run dev 실행 후 node test/server/mcp-smoke.mjs
import assert from 'node:assert/strict';
import { log } from 'node:console';
import { URL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = new URL('http://127.0.0.1:8787/mcp');
const health = await globalThis.fetch(new URL('/health', endpoint)).then((response) => response.json());
assert.deepEqual(health, { ok: true, name: 'voice-calendar-mcp', auth_mode: 'none', eval_mode: '0' });
log('/health: ok');
const transport = new StreamableHTTPClientTransport(endpoint);
const client = new Client({ name: 'voice-calendar-local-smoke', version: '0.1.0' });
const from = '2026-12-15T09:00:00+09:00';
const to = '2026-12-15T18:00:00+09:00';
const scenarios = [
  ['get_context', {}, 'ok'],
  ['update_rules', { buffer_min: 25 }, 'ok'],
  ['list_events', { from, to }, 'E_AUTH'],
  ['find_free_time', { from, to, duration_min: 30 }, 'E_AUTH'],
  ['convert_lunar', { month: 1, day: 1, years: [2026] }, 'ok'],
  ['prepare_event', { title: '치과', start: '2026-12-15T15:00:00+09:00', utterance: '12월 15일 화요일 오후 세 시' }, 'E_AUTH'],
  ['prepare_update', { target: { event_id: 'smoke-event' }, changes: { shift_min: 30 }, utterance: '' }, 'E_AUTH'],
  ['prepare_delete', { target: { event_id: 'smoke-event' } }, 'E_AUTH'],
  ['confirm', { confirm_token: 'ct_AAAAAAAAAAAAAAAAAAAAAA' }, 'E_TOKEN_NOT_FOUND'],
  ['undo_last', {}, 'ok'],
];

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), scenarios.map(([name]) => name).sort());
  for (const tool of tools) {
    if (['confirm', 'undo_last'].includes(tool.name)) assert.equal(tool.annotations?.destructiveHint, true);
  }
  for (const [name, args, expected] of scenarios) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, name);
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.data?.error_code ?? data.status, expected, name);
    if (name === 'get_context' && data.data.rules.buffer_min === 25) {
      scenarios[1][1].buffer_min = 26;
    }
    log(name + ' ' + expected);
  }
} finally {
  await transport.terminateSession().catch(() => {});
  await client.close();
}