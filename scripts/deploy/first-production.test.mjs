import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callback, checkNewWorker, credentials, deploy, verify } from './first-production.mjs';

const web = { client_id:'fake.apps.googleusercontent.com', client_secret:'fixture-private',
  redirect_uris:[callback] };
const email = 'demo+calendar@example.org';
const valid = credentials('\uFEFF' + JSON.stringify({web}), email);
const bindings = ['KV','OAUTH_KV'].map((binding,i) => ({binding, id:String(i+1).repeat(32)}));
const kv = bindings.map(({binding,id}) => ({title:'voice-calendar-mcp-' + binding, id}));
const ok = value => ({status:0, stdout:JSON.stringify(value)});
const absent = { status:1, stdout:'', stderr:'Worker "voice-calendar-mcp" (env: production) not found.\nIf this is a new Worker, run ' };
const registered = [...Object.keys(valid), 'COOKIE_ENCRYPTION_KEY', 'TOKEN_ENC_KEY'].map(name => ({name}));

test('web JSON only, exact production callback, no raw parse failures', () => {
  assert.equal(valid.GOOGLE_CLIENT_ID, web.client_id);
  assert.equal(valid.GOOGLE_CLIENT_SECRET, web.client_secret);
  assert.equal(valid.ALLOWED_EMAILS, email);
  for (const text of ['{fixture-private', JSON.stringify({installed:web}),
    JSON.stringify({web:{...web,client_secret:''}}), JSON.stringify({web:{...web,client_id:'bad'}}),
    JSON.stringify({web:{...web,redirect_uris:[callback + '/']}})]) {
    assert.throws(() => credentials(text,email), error => !error.message.includes('fixture-private'));
  }
});
test('reject invalid or multiple allowed emails', () => {
  for (const value of ['', 'a@localhost', '.a@example.org', 'a@-bad.com', email + ',' + email, email + '\nother']) {
    assert.throws(() => credentials(JSON.stringify({web}), value), /이메일/);
  }
});
test('refuse existing Worker even without keys, ambiguous errors, and wrong account KV', () => {
  for (const result of [ok([]), ok(registered), {status:1,stderr:'Unauthorized'},
    {...absent,status:null}, {...absent,stderr:'Worker "other" (env: production) not found.'}]) {
    assert.throws(() => checkNewWorker(([cmd]) => cmd === 'kv' ? ok(kv) : result, bindings));
  }
  assert.throws(() => checkNewWorker(() => ok(kv.slice(1)), bindings), /KV/);
});

function scenario(t, options = {}) {
  const work = mkdtempSync(join(tmpdir(), 'vc-test-'));
  t.after(() => rmSync(work,{recursive:true,force:true}));
  const file = join(work,'secrets.json');
  const calls = [];
  let lookups = 0;
  const run = () => deploy({
    work, input:valid, fixture:options.fixture ?? false, config:() => bindings,
    approve:async () => options.answer ?? 'DEPLOY',
    call(args) {
      calls.push(args[0]);
      if (args[0] === 'kv') return ok(kv);
      if (args[0] === 'secret') return ++lookups === 2 && options.race ? ok(registered) : absent;
      assert.equal(args[0], 'deploy');
      assert.equal(args.includes('--dry-run'), !!options.fixture);
      assert.equal(args.at(-1), file);
      const values = JSON.parse(readFileSync(file,'utf8'));
      assert.equal(Object.keys(values).length, 5);
      assert.equal(values.GOOGLE_CLIENT_SECRET, web.client_secret);
      assert.ok(/^[a-f0-9]{64}$/.test(values.COOKIE_ENCRYPTION_KEY));
      const tokenKey = Buffer.from(values.TOKEN_ENC_KEY,'base64');
      assert.equal(tokenKey.length,32);
      assert.ok(tokenKey.toString('hex') !== values.COOKIE_ENCRYPTION_KEY);
      for (const value of Object.values(values)) assert.ok(!args.join(' ').includes(value));
      return options.fail ? {status:1, stderr:values.GOOGLE_CLIENT_SECRET} : ok({});
    },
    postCheck:async () => {
      assert.equal(existsSync(file),false);
      return !options.unhealthy;
    },
  });
  return {run, file, calls};
}

test('only exact approval can deploy', async t => {
  for (const answer of ['', 'yes','deploy','DEPLOY ']) {
    const {run,file,calls} = scenario(t,{answer});
    assert.match(await run(), /취소/);
    assert.equal(existsSync(file),false);
    assert.ok(!calls.includes('deploy'));
  }
});
test('new Worker appearing during approval prevents upload', async t => {
  const {run,file,calls} = scenario(t,{race:true});
  await assert.rejects(run(), /기존 Worker/);
  assert.ok(!calls.includes('deploy'));
  assert.equal(existsSync(file),false);
});
test('fixture mode uses only dry-run', async t => {
  const {run,file,calls} = scenario(t,{fixture:true});
  await run();
  assert.deepEqual(calls,['deploy']);
  assert.equal(existsSync(file),false);
});
test('mock upload receives only a path, with cleanup before verification', async t => {
  const {run,file,calls} = scenario(t);
  await run();
  assert.deepEqual(calls,['kv','secret','kv','secret','deploy']);
  assert.equal(existsSync(file),false);
});
test('cleanup after deploy and verification failures, never repeat upload', async t => {
  for (const options of [{fail:true},{unhealthy:true}]) {
    const {run,file,calls} = scenario(t,options);
    await assert.rejects(run(), error => /실패/.test(error.message) && !error.message.includes(web.client_secret));
    assert.equal(calls.filter(c => c === 'deploy').length,1);
    assert.equal(existsSync(file),false);
  }
});
test('post-check requires all five names, correct mode, 401 and 404', async () => {
  const health = {ok:true,name:'voice-calendar-mcp',auth_mode:'oauth',eval_mode:'0'};
  const routes = {'GET /health':200,'GET /mcp':401,'POST /__eval/state':404};
  const check = (names, body = health, statuses = routes) => verify(() => ok(names), async (path,method) =>
    ({status:statuses[method + ' ' + path],json:async () => body}));
  assert.equal(await check(registered),true);
  assert.equal(await check(registered.slice(1)),false);
  assert.equal(await check([...registered,{name:'EVAL_SECRET'}]),false);
  assert.equal(await check(registered,{...health,eval_mode:'1'}),false);
  assert.equal(await check(registered,{...health,auth_mode:'none'}),false);
  for (const key of Object.keys(routes)) assert.equal(await check(registered,health,{...routes,[key]:302}),false);
});
