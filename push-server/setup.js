// Run once for a new personal server. Keep both generated files out of source control.
import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const database = process.argv[2];
if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(database)) throw new Error('Specify a D1 database UUID');
if (existsSync('wrangler.jsonc') || existsSync('secrets.json')) throw new Error('Configuration already exists');
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const key = privateKey.export({ format: 'jwk' });
const raw = Buffer.concat([Buffer.of(4), Buffer.from(key.x, 'base64url'), Buffer.from(key.y, 'base64url')]);
const write = (name, value) => writeFileSync(name, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
write('secrets.json', { VAPID_KEY: JSON.stringify(key), PAIR_CODE: randomBytes(18).toString('base64url') });
write('wrangler.jsonc', {
  name: 'spiderkeeper-push', main: 'worker.js', compatibility_date: '2025-11-01', workers_dev: true,
  vars: { PUBLIC_KEY: raw.toString('base64url') },
  triggers: { crons: ['* * * * *'] },
  d1_databases: [{ binding: 'DB', database_name: 'spiderkeeper-push', database_id: database }]
});
