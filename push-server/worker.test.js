import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { handle, tick, sendPush } from './worker.js';
import { scheduleFor } from '../push.js';

const origin = 'https://redkoivan7-wq.github.io';
const token = crypto.randomUUID();
const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const subscription = {
  endpoint: 'https://web.push.apple.com/fake',
  keys: { p256dh: keyPair().publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('base64url'),
    auth: randomBytes(16).toString('base64url') }
};
const row = { date: '2024-01-31', time: '09:30', repeat: { every: 'monthly', until: '', completed: [] } };
const body = { subscription, zone: 'Asia/Novosibirsk', code: 'test', schedule: [row] };
function server() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const DB = { prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      first: () => stmt.get(),
      all: () => ({ results: stmt.all() }),
      bind: (...args) => ({ first: () => stmt.get(...args), run: () => ({ meta: stmt.run(...args) }) })
    };
  } };
  const env = { DB, PAIR_CODE: 'test' };
  const post = (path, data, send) => {
    const text = JSON.stringify(data);
    const request = new Request('https://example.org/' + path, { method: 'POST', body: text,
      headers: { origin, Authorization: 'Bearer ' + token, 'Content-Length': Buffer.byteLength(text) } });
    return handle(request, env, send).then(r => r.status);
  };
  return { post, env, db };
}
test('only schedule metadata, paired devices and known push providers', async () => {
  assert.deepEqual(scheduleFor([{ ...row, title: 'Private', petId: '1', note: 'Secret' },
    { ...row, done: true }, { ...row, time: '' }]), [row]);
  const { post } = server();
  assert.equal(await post('sync', { ...body, code: 'wrong' }), 401);
  assert.equal(await post('sync', { ...body, subscription: { ...subscription, endpoint: 'https://example.org' } }), 400);
  assert.equal(await post('sync', { ...body, schedule: [{ ...row, repeat: { ...row.repeat, every: 0 } }] }), 400);
  assert.equal(await post('sync', body), 200);
  assert.equal(await post('sync', { ...body, code: undefined }), 200);
  assert.equal(await post('test', {}, async (_, __, payload) => payload.test ? 201 : 400), 200);
  assert.equal(await post('remove', {}), 200);
  assert.equal(await post('test', {}), 401);
});
test('local time, leap day, grouped delivery, retries, deduplication and cancellation', async () => {
  const { env, post, db } = server();
  await post('sync', { ...body, schedule: [row, row] });
  db.exec('UPDATE devices SET since=0');
  const time = Date.parse('2024-02-29T02:30:00Z');
  const calls = [];
  const send = async (_, __, payload) => { calls.push(payload); return calls.length === 1 ? 503 : 201; };
  for (const delay of [-1, 0, 1, 2, 4]) await tick(env, time + delay * 60000, send);
  assert.equal(calls.length, 2);
  assert.equal(db.prepare('SELECT last_run FROM scheduler').get().last_run, time + 4 * 60000);
  assert.deepEqual(calls[1], { date: '2024-02-29', time: '09:30', rules: ['2024-01-31/monthly'] });
  await post('sync', { ...body, schedule: [{ ...row, repeat: { ...row.repeat, completed: ['2024-03-31'] } }] });
  await tick(env, Date.parse('2024-03-31T02:30:00Z'), send);
  assert.equal(calls.length, 2);
  await tick(env, Date.parse('2024-04-30T02:30:00Z'), async () => 410);
  assert.equal(db.prepare('SELECT * FROM devices').all().length, 0);
});
test('valid Web Push envelope without a live device', async t => {
  const pair = keyPair();
  const env = { VAPID_KEY: JSON.stringify(pair.privateKey.export({ format: 'jwk' })),
    PUBLIC_KEY: pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('base64url') };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, subscription.endpoint);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('content-encoding'), 'aes128gcm');
    assert.equal(headers.get('ttl'), '3600');
    assert.match(headers.get('authorization'), /^vapid /i);
    assert(init.body.byteLength > 50);
    return new Response(null, { status: 201 });
  });
  assert.equal(await sendPush(env, subscription, { test: true }), 201);
});

test('a repeated local minute during the autumn clock change is delivered once', async () => {
  const { env, post, db } = server();
  await post('sync', { ...body, zone: 'Europe/Berlin', schedule: [{ date: '2025-10-26', time: '02:30' }] });
  db.exec('UPDATE devices SET since=0');
  let count = 0;
  for (const utc of ['00:30', '01:30']) {
    await tick(env, Date.parse('2025-10-26T' + utc + ':00Z'), async () => { count++; return 201; });
  }
  assert.equal(count, 1);
});
