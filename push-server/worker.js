import { buildPushPayload } from '@block65/webcrypto-web-push';
import { clock, day, scheduled, validateSchedule } from '../model.js';

const origin = 'https://redkoivan7-wq.github.io';
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'no-store'
};
const reply = (status, data = {}) => Response.json(data, { status, headers: cors });
const query = (db, sql, ...args) => db.prepare(sql).bind(...args);
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(text))), n => n.toString(16).padStart(2, '0')).join('');

function formatter(zone) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
}

function cleanSubscription({ endpoint, keys }) {
  const url = new URL(endpoint);
  const allowed = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com',
    'wns.windows.com', 'notify.windows.com'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port || endpoint.length > 4096 ||
      !allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host)) ||
      !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) {
    throw new Error('Invalid subscription');
  }
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

function cleanSchedule(rows) {
  if (!Array.isArray(rows) || rows.length > 500) throw new Error('Invalid schedule');
  return rows.map(({ date, time, repeat }) => {
    if (!time || typeof time !== 'string') throw new Error('Missing time');
    const row = { date: day(date, true), time: clock(time) };
    if (repeat) {
      row.repeat = { every: repeat.every, until: repeat.until, completed: repeat.completed };
      validateSchedule(row);
    }
    return row;
  });
}

export async function sendPush(env, subscription, payload) {
  const init = await buildPushPayload({ data: payload, options: { ttl: 3600 } }, subscription, {
    subject: origin + '/SpiderKeeper/', publicKey: env.PUBLIC_KEY, privateKey: JSON.parse(env.VAPID_KEY).d
  });
  const response = await fetch(subscription.endpoint, { ...init, redirect: 'manual' });
  return response.status;
}

export async function handle(request, env, send = sendPush) {
  if (request.headers.get('Origin') !== origin) return reply(403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const path = new URL(request.url).pathname;
  if (path === '/key' && request.method === 'GET') return reply(200, { key: env.PUBLIC_KEY });
  if (request.method !== 'POST' || !['/sync', '/test', '/remove'].includes(path)) return reply(404);
  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer [a-zA-Z0-9_-]{32,64}$/.test(auth)) return reply(401);
  const id = await digest(auth);
  const db = env.DB;
  const device = await query(db, 'SELECT * FROM devices WHERE id=?', id).first();
  if (path === '/remove') {
    await query(db, 'DELETE FROM devices WHERE id=?', id).run();
    return reply(200);
  }
  if (path === '/test') {
    if (!device) return reply(401);
    const status = await send(env, JSON.parse(device.subscription), { test: true });
    return reply(status >= 200 && status < 300 ? 200 : 502);
  }
  const length = Number(request.headers.get('Content-Length'));
  if (!length || length > 128000) return reply(413);
  let subscription, schedule, zone;
  try {
    const body = await request.json();
    if (!device && (!env.PAIR_CODE || body.code !== env.PAIR_CODE)) return reply(401);
    zone = body.zone;
    if (typeof zone !== 'string' || zone.length > 80) return reply(400);
    formatter(zone);
    subscription = JSON.stringify(cleanSubscription(body.subscription));
    schedule = JSON.stringify(cleanSchedule(body.schedule));
  } catch { return reply(400); }
  await query(db, 'INSERT INTO devices(id,subscription,schedule,zone,since) VALUES(?,?,?,?,?) ' +
    'ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription,schedule=excluded.schedule,zone=excluded.zone',
    id, subscription, schedule, zone, Math.floor(Date.now() / 60000)).run();
  const heartbeat = await db.prepare('SELECT last_run FROM scheduler WHERE id=1').first();
  return reply(200, { ready: Boolean(heartbeat && Date.now() - heartbeat.last_run < 300000) });
}

// Retry missed ticks for four minutes. A local minute is claimed once, including at a DST fold.
export async function tick(env, timestamp, send = sendPush) {
  const db = env.DB;
  const minute = Math.floor(timestamp / 60000);
  if (minute % 60 === 0) await query(db, 'DELETE FROM deliveries WHERE created < ?', minute - 2880).run();
  const { results } = await db.prepare('SELECT * FROM devices').all();
  for (const { id, subscription, schedule, zone, since } of results) {
    const rows = JSON.parse(schedule);
    if (!rows.length) continue;
    const local = formatter(zone);
    for (let at = Math.max(since, minute - 4); at <= minute; at++) {
      const stamp = local.format(at * 60000);
      const date = stamp.slice(0, 10), time = stamp.slice(-5);
      const due = rows.filter(row => row.time === time && scheduled(row, date) && !row.repeat?.completed.includes(date));
      if (!due.length) continue;
      const claim = await query(db, 'INSERT OR IGNORE INTO deliveries(device,stamp,created) ' +
        'SELECT id,?,? FROM devices WHERE id=? AND schedule=?', stamp, minute, id, schedule).run();
      if (!claim.meta.changes) continue;
      let status;
      const rules = [...new Set(due.map(row => row.date + '/' + (row.repeat?.every ?? '')))].slice(0, 60);
      try { status = await send(env, JSON.parse(subscription), { date, time, rules }); }
      catch { status = 503; }
      if (status === 404 || status === 410) {
        await query(db, 'DELETE FROM devices WHERE id=? AND subscription=?', id, subscription).run();
        break;
      }
      if (status === 429 || status >= 500) {
        await query(db, 'DELETE FROM deliveries WHERE device=? AND stamp=?', id, stamp).run();
      }
    }
  }
  await query(db, 'INSERT INTO scheduler(id,last_run) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_run=excluded.last_run',
    timestamp).run();
}

export default {
  fetch: (request, env) => handle(request, env),
  scheduled: (event, env) => tick(env, event.scheduledTime)
};
