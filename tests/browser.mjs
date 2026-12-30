import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve } from './serve.mjs';

const commonPaths = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
];
const executable = process.env.SPIDERKEEPER_BROWSER || commonPaths.find(existsSync);
assert(executable, 'Set SPIDERKEEPER_BROWSER to a Chromium browser executable.');
const scratch = resolve(tmpdir());
const temp = await mkdtemp(join(scratch, 'spiderkeeper-browser-'));
assert.equal(dirname(temp), scratch);
assert(basename(temp).startsWith('spiderkeeper-browser-'));
const downloads = join(temp, 'downloads');
let workerVersion = '3';
let registrationId;
// Capture the notification passed to the OS without ringing the developer's device.
const captureNotification = `
self.registration.showNotification = async (title, options) => {
  for (const client of await self.clients.matchAll()) client.postMessage({ title, options });
};
`;
const { server, url } = await serve(0, (path, body) => path === 'sw.js'
  ? body.toString().replace("const CACHE = PREFIX + '3';", "const CACHE = PREFIX + '" + workerVersion + "';") + captureNotification : body);
const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run',
  '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + join(temp, 'profile'),
  'about:blank'], { windowsHide: true, stdio: process.env.SPIDERKEEPER_BROWSER_DEBUG ? 'inherit' : 'ignore' });
browser.on('error', error => console.error(error));
let socket;

async function until(fn, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const result = await fn();
    if (result) return result;
    await sleep(70);
  } while (Date.now() < end);
  throw new Error('Timed out: ' + label);
}
const pending = new Map();
const runtimeErrors = [];
let nextId = 0;
let session;
function send(method, params = {}, sessionId = session) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId: sessionId || undefined }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
const check = (expression, label) => until(() => evaluate(expression), label);
const text = value => JSON.stringify(value);
const exists = selector => 'Boolean(document.querySelector(' + text(selector) + '))';
const click = selector => evaluate('document.querySelector(' + text(selector) + ').click()');
const clickLabel = label => evaluate(
  "[...document.querySelectorAll('button,a')].find(el => el.textContent.trim() === " + text(label) + ').click()');
const includes = value => 'Boolean(document.body?.innerText.includes(' + text(value) + '))';
const value = (name, value) => evaluate('(() => { const el = document.querySelector(' +
  text('#form [name="' + name + '"]') + '); el.value = ' + text(value) +
  "; el.dispatchEvent(new Event('change', {bubbles:true})); })()");
const file = (name, filename, content, mime) => evaluate(`(() => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([Uint8Array.from(atob(` + text(content) + `), c => c.charCodeAt(0))],
    ` + text(filename) + `, { type: ` + text(mime) + ` }));
  document.querySelector(` + text('#form [name="' + name + '"]') + `).files = transfer.files;
})()`);
const go = async route => {
  await evaluate('new Promise(resolve => { const route = ' + text('#' + route) +
    '; if (location.hash === route) return resolve(); addEventListener("hashchange", resolve, {once:true}); location.hash = route; })');
  await check(exists('#nav [aria-current="page"]'), route);
};
const submit = async () => {
  await click('#submit');
  await check('!document.querySelector("dialog").open || !document.querySelector("#form-error").hidden', 'save form');
  const error = await evaluate('document.querySelector("dialog").open && document.querySelector("#form-error").textContent');
  assert.equal(error, false);
};
async function attach(targetId) {
  ({ sessionId: session } = await send('Target.attachToTarget', { targetId, flatten: true }, null));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
}
const reopen = async () => {
  await send('Page.reload');
  await check(exists('#nav [aria-current]'), 'reloaded app');
};
const legacy = JSON.stringify({
  pets: [{ id: 1, name: 'Джипи', species: 'Никарагуа (вид уточняется)' },
    { id: 2, name: '<img src=x onerror=alert(1)>', species: 'Прежняя карточка' }],
  events: [{ petId: 1, type: 'Линька', date: '2026-11-08', note: 'Исходная линька' },
    { petId: 2, type: 'Вода', date: '2026-11-15', note: 'Исходная вода' }]
});

try {
  const endpoint = await until(async () => {
    try { return (await readFile(join(temp, 'profile', 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/); }
    catch { return false; }
  }, 'Chromium debugger');
  socket = new WebSocket('ws://127.0.0.1:' + endpoint.join(''));
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'ServiceWorker.workerRegistrationUpdated') {
      for (const reg of message.params.registrations) if (reg.scopeURL === url) registrationId = reg.registrationId;
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails);
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(new Error(JSON.stringify(message.error)));
    else call.resolve(message.result);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const targets = await send('Target.getTargets', {}, null);
  await attach(targets.targetInfos.find(info => info.type === 'page').targetId);
  await send('ServiceWorker.enable');

  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ` + text(new URL(url).origin) +
    ` && !sessionStorage.getItem('seeded')) {
      localStorage.setItem('spiderkeeper_v1', ` + text(legacy) + `);
      sessionStorage.setItem('seeded', '1');
    }` });
  await send('Page.navigate', { url: url + '?utm_source=test' });
  await check(includes('Исходная линька'), 'legacy migration');
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 2);
  assert(await evaluate(includes('<img src=x onerror=alert(1)>')));
  assert.equal(await evaluate('document.querySelectorAll("img[src=x]").length'), 0);
  assert.equal(await evaluate('localStorage.getItem("spiderkeeper_v1")'), legacy);

  await clickLabel('Добавить паука');
  await value('name', 'Рыжик');
  await value('scientific', 'Tliltocatl albopilosus');
  await value('species', 'Курчавый птицеед');
  await value('sizeCm', '4');
  await value('sex', 'female');
  await value('maturity', 'juvenile');
  const image = (await readFile(new URL('../icons/apple-touch-icon.png', import.meta.url))).toString('base64');
  await file('photo', 'photo.png', image, 'image/png');
  await submit();
  await evaluate('[...document.querySelectorAll(".collection-card")].find(card => card.innerText.includes("Рыжик")).scrollIntoView({block:"center"})');
  await check('Boolean([...document.images].find(img => img.alt === "Фото питомца Рыжик" && img.naturalWidth === 180))', 'IndexedDB photo');
  const passport = await evaluate('[...document.querySelectorAll(".pet-card h2 a")].find(a => a.textContent === "Рыжик").hash.slice(1)');
  await go(passport);
  await clickLabel('Изменить');
  await value('name', 'Рыжик обновлён');
  await submit();
  await click('details summary');
  assert(await evaluate(includes('Рыжик → Рыжик обновлён')));
  await go('pets');
  await evaluate('(() => { const input = document.querySelector("input[type=search]"); input.value = "Tliltocatl"; input.dispatchEvent(new Event("input")); })()');
  assert.equal(await evaluate('document.querySelectorAll(".collection-card").length'), 1);
  const filter = (title, value) => evaluate('(() => { const input = [...document.querySelectorAll("select")].find(el => el.getAttribute("aria-label") === ' +
    text(title) + '); input.value = ' + text(value) + '; input.dispatchEvent(new Event("change")); })()');
  await filter('Пол', 'male');
  assert.equal(await evaluate('document.querySelectorAll(".collection-card").length'), 0);
  await filter('Пол', 'female');
  await filter('Вид списка', 'rows');
  assert(await evaluate(exists('.compact .collection-card')));
  await filter('Пол', '');
  await evaluate('(() => { const input = document.querySelector("input[type=search]"); input.value = ""; input.dispatchEvent(new Event("input")); })()');
  await go(passport);

  await clickLabel('Кормление');
  await value('detail', 'Сверчок');
  await value('note', 'Кормление прошло');
  await submit();
  await clickLabel('Линька');
  await value('date', '2026-10-27');
  await value('before', '3');
  await value('after', '4');
  await value('note', 'Линька в октябре');
  await submit();
  await clickLabel('Линька');
  await value('before', '4');
  await value('after', '4.8');
  await value('note', 'Линька завершена');
  await evaluate('document.querySelector("[name=attachment]").click()');
  await submit();
  assert(await evaluate(includes('От предыдущей линьки')));
  assert.equal(await evaluate('document.querySelectorAll(".chart-point").length'), 4);
  await clickLabel('Записать размер');
  await value('metric', 'body');
  await value('size', '2.5');
  await submit();
  assert.equal(await evaluate('document.querySelectorAll(".chart").length'), 2);

  const image2 = (await readFile(new URL('../icons/icon-512.png', import.meta.url))).toString('base64');
  await clickLabel('Добавить фото');
  await file('photo', 'after.png', image2, 'image/png');
  await value('caption', 'После линьки');
  await value('date', '2026-11-10');
  await submit();
  assert.equal(await evaluate('document.querySelectorAll(".album-item").length'), 2);
  await clickLabel('Сделать главным');
  await click('button[aria-label="Открыть основное фото"]');
  await check(exists('.lightbox[open] img'), 'full screen image');
  await clickLabel('Закрыть фото');
  await go(passport + '/compare');
  await check('document.querySelectorAll(".compare-pair img").length === 2', 'comparison photos');
  assert(await evaluate(includes('После линьки')));
  await go(passport);
  await evaluate('[...document.querySelectorAll(".album-item")].at(-1).querySelector(".actions button:last-child").click()');
  await click('#submit');
  await check(includes('Снимок используется в истории линьки'), 'linked photo protection');
  await click('#cancel');
  await clickLabel('Добавить фото');
  await file('photo', 'loose.png', image, 'image/png');
  await value('caption', 'Удаляемый снимок');
  await value('date', '2026-11-01');
  await submit();
  await evaluate('[...document.querySelectorAll(".album-item")].find(el => el.innerText.includes("Удаляемый снимок")).querySelector(".actions button:last-child").click()');
  await submit();
  assert.equal(await evaluate('document.querySelectorAll(".album-item").length'), 2);
  await click('#status button');
  await check('document.querySelectorAll(".album-item").length === 3', 'undo deleted photo');
  await evaluate('[...document.querySelectorAll(".album-item")].find(el => el.innerText.includes("Удаляемый снимок")).scrollIntoView()');
  await check('Boolean([...document.querySelectorAll(".album-item")].find(el=>el.innerText.includes("Удаляемый снимок")).querySelector("img")?.naturalWidth)', 'undo restores blob');
  await evaluate('[...document.querySelectorAll(".album-item")].find(el => el.innerText.includes("Удаляемый снимок")).querySelector(".actions button:last-child").click()');
  await submit();

  await go('terraria');
  await clickLabel('Добавить террариум');
  await value('name', 'Стеллаж A');
  await value('length', '30');
  await value('tempMax', '24');
  await submit();
  await clickLabel('Добавить террариум');
  await value('name', 'Стеллаж B');
  await submit();
  const terrariums = await evaluate('[...document.querySelectorAll(".pet-card h2 a")].map(el => el.hash.slice(1))');
  await go(terrariums[0]);
  await clickLabel('Изменить');
  await value('length', '32');
  await submit();
  assert(await evaluate(includes('32 см')));
  await clickLabel('Записать измерение');
  await value('temperature', '27');
  await value('humidity', '74');
  await submit();
  assert(await evaluate(includes('За пределами вашего диапазона')));
  await clickLabel('Записать обслуживание');
  await value('note', 'Убрали грунт');
  await submit();
  await clickLabel('Назначить паука');
  await value('pet', decodeURIComponent(passport.split('/')[1]));
  await submit();
  assert(await evaluate(includes('Текущий питомец · Рыжик обновлён')));
  await go(passport);
  await clickLabel('Переселить');
  await value('terrarium', decodeURIComponent(terrariums[1].split('/')[1]));
  await value('note', 'Подрос');
  await submit();
  assert(await evaluate(includes('Стеллаж A → Стеллаж B')));
  await go(terrariums[0]);
  assert(await evaluate(includes('Террариум свободен')));
  await go(terrariums[1]);
  assert(await evaluate(includes('Текущий питомец · Рыжик обновлён')));
  await go('analytics');
  assert(await evaluate(includes('27 °C')));

  await go('home');
  await clickLabel('Добавить корм');
  assert(await evaluate('document.querySelector("[name=pin]").checked'));
  await click('#cancel');
  await go('feeds');
  await clickLabel('Добавить корм');
  await value('name', 'Тараканы');
  await value('initial', '8');
  await value('price', '75');
  await submit();
  const feed = await evaluate('document.querySelector(".feed-tile h2 a").hash.slice(1)');
  await go(passport);
  await clickLabel('Кормление');
  await value('feed', decodeURIComponent(feed.split('/')[1]));
  await evaluate('document.querySelector("[name=debit]").click()');
  await value('count', '3');
  await evaluate('document.querySelector("#submit").click(); document.querySelector("#submit").click()');
  await check('!document.querySelector("#dialog").open', 'double-submitted feeding');
  await go(feed);
  assert(await evaluate(includes('Остаток · 5 шт.')));
  await go(passport);
  await evaluate('[...document.querySelectorAll(".items li")].find(el => el.innerText.includes("Тараканы") && el.innerText.includes("Кормление")).querySelector("button").click()');
  await value('note', 'Кормление сверено');
  await submit();
  await go(feed);
  assert(await evaluate(includes('Остаток · 5 шт.')));
  await go(passport);
  await clickLabel('Кормление');
  await value('type', 'Отказ от корма');
  await value('feed', decodeURIComponent(feed.split('/')[1]));
  assert(await evaluate('document.querySelector("[name=debit]").disabled'));
  await submit();
  await go(feed);
  assert(await evaluate(includes('Остаток · 5 шт.')));
  await evaluate('[...document.querySelectorAll(".items li")].find(el => el.innerText.includes("Кормление")).querySelector("button").click()');
  await submit();
  assert(await evaluate(includes('Остаток · 8 шт.')));
  await clickLabel('Исправить остаток');
  await value('count', '4');
  await submit();
  await clickLabel('Уменьшить количество');
  await value('count', '7');
  await click('#submit');
  await check(includes('На складе недостаточно'), 'negative stock blocked');
  await click('#cancel');
  assert(await evaluate(includes('Остаток · 4 шт.')));

  await go('care');
  assert(await evaluate(includes('Сверчок')));
  assert(await evaluate(includes('Линька завершена')));
  await clickLabel('Напоминание');
  await value('title', 'Поставить поилку');
  await submit();
  await click('.day[aria-current="date"]');
  assert(await evaluate(includes('Поставить поилку')));
  assert(await evaluate(includes('Кормление прошло')));
  assert(!(await evaluate(includes('Исходная линька'))));
  await clickLabel('Готово');
  await check(exists('.items .done'), 'complete reminder');
  await reopen();
  await check(includes('Поставить поилку'), 'persistence after reload');
  assert(await evaluate(includes('Исходная вода')));

  await go('care/1');
  await clickLabel('Сегодня');
  const today = await evaluate('document.querySelector(".day[aria-current]").dataset.date');
  const next = new Date(Date.parse(today) + 3 * 86400000).toISOString().slice(0, 10);
  const dayButton = date => '.day[data-date="' + date + '"]';
  await clickLabel('Напоминание');
  assert.equal(await evaluate('document.querySelector("#form [name=petId]").value'), '1');
  assert.equal(await evaluate('document.querySelector("#form [name=date]").value'), today);
  await value('title', 'Проверить поилку');
  await value('repeat', 'custom');
  await value('interval', '3');
  await value('until', next);
  await value('time', '09:30');
  assert(await evaluate(includes('Первые даты')));
  const captureCare = async label => {
    if (!process.env.SPIDERKEEPER_SCREENSHOT_DIR) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.SPIDERKEEPER_SCREENSHOT_DIR, label + '.png'), Buffer.from(data, 'base64'));
  };
  for (const width of [320, 375, 430, 768, 1280, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 800 });
    assert(await evaluate('document.querySelector("#dialog").scrollWidth <= document.querySelector("#dialog").clientWidth'),
      'reminder form overflow at ' + width);
  }
  await captureCare('schedule');
  await submit();
  await check(exists(dayButton(today) + ' .pending'), 'calendar pending');
  await captureCare('calendar');
  await clickLabel('Готово');
  await check(exists(dayButton(today) + ' .complete'), 'marked for today');
  if (today.slice(0, 7) !== next.slice(0, 7)) await click('button[aria-label="Следующий месяц"]');
  await click(dayButton(next));
  assert(await evaluate(includes('Проверить поилку')));
  assert(!(await evaluate(exists('.reminders .done'))));
  await clickLabel('Готово');
  await check(exists(dayButton(next) + ' .complete'), 'series completed');
  await go('home');
  assert(!(await evaluate(includes('Проверить поилку'))));
  await go('care/1');
  await click(dayButton(next));
  await clickLabel('Вернуть');
  await check(exists(dayButton(next) + ' .pending'), 'undo only second date');
  await clickLabel('Сегодня');
  assert(await evaluate(exists(dayButton(today) + ' .complete')));
  await go('care/2');
  assert(!(await evaluate(includes('Проверить поилку'))));
  await go('home');
  assert(await evaluate(includes('Проверить поилку')));
  await send('Emulation.clearDeviceMetricsOverride');

  await go('game');
  await clickLabel('Начать охоту');
  await check(includes('Охота идёт.'), 'game running');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await evaluate('document.querySelector("#terrarium").scrollIntoView({block:"center"})');
  const box = await evaluate('document.querySelector("#terrarium").getBoundingClientRect().toJSON()');
  await evaluate("globalThis.aim = null; const arc = CanvasRenderingContext2D.prototype.arc;" +
    "CanvasRenderingContext2D.prototype.arc = function (...args) {" +
    "if (this.canvas.id === 'terrarium' && args[2] === 11) globalThis.aim = args.slice(0, 2);" +
    "return arc.apply(this, args); };");
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width * .76, y: box.y + box.height * .64 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await check('globalThis.aim && Math.abs(aim[0] - 640 * .76) < 3 && Math.abs(aim[1] - 460 * .64) < 3', 'touch steering target');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  for (let i = 0; i < 80; i++) {
    if (await evaluate('Number(document.querySelector(".game-stats > div strong").textContent) > 0')) break;
    const x = box.x + box.width * (.12 + (i % 5) * .19);
    const y = box.y + box.height * (.13 + (i % 7) * .12);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(230);
  }
  await check('Number(localStorage.getItem("spiderkeeper_game_record")) >= 10', 'collision and saved record');
  await clickLabel('Пауза');
  await check(includes('Охота на паузе.'), 'pause');
  const frozen = await evaluate('document.querySelector("#terrarium").toDataURL()');
  await sleep(180);
  assert.equal(await evaluate('document.querySelector("#terrarium").toDataURL()'), frozen);
  await clickLabel('Продолжить');
  await check(includes('Охота идёт.'), 'resume');
  await clickLabel('Пауза');
  const record = await evaluate('Number(localStorage.getItem("spiderkeeper_game_record"))');

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 680, deviceScaleFactor: 1, mobile: true });
  await go('home');
  await click('.camera');
  assert(await evaluate('document.querySelector("#dialog").scrollWidth <= document.querySelector("#dialog").clientWidth'));
  await value('coverSource', '0');
  await check('document.querySelector(".cover-preview img")?.naturalWidth > 0', 'album preview');
  await submit();
  await check('document.querySelector(".hero img")?.naturalWidth > 0', 'album cover');
  await click('.camera');
  await file('cover', 'cover.png', image2, 'image/png');
  await evaluate('document.querySelector("[name=cover]").dispatchEvent(new Event("change"))');
  await check('document.querySelector(".cover-preview img")?.naturalWidth === 512', 'upload preview');
  await submit();
  await reopen();
  await check('document.querySelector(".hero img")?.naturalWidth === 512', 'saved cover');
  await clickLabel('Выбрать корм');
  const feedId = decodeURIComponent(feed.split('/')[1]);
  await value('feedId', feedId);
  await submit();
  await check(includes('4 шт.') + ' && ' + exists('.available'), 'selected stock balance');
  await click('#nav .add');
  await click('.menu .menu-row');
  assert.equal(await evaluate('document.querySelector("[name=feed]").value'), feedId);
  assert(!(await evaluate('document.querySelector("[name=debit]").checked')));
  await click('[name=debit]');
  await value('feed', '');
  assert(await evaluate('document.querySelector("[name=debit]").disabled && !document.querySelector("[name=debit]").checked'));
  assert(await evaluate('document.querySelector("#dialog").scrollWidth <= document.querySelector("#dialog").clientWidth'));
  await click('.food-choices button:nth-child(3)');
  assert.equal(await evaluate('document.querySelector("[name=detail]").value'), 'Саранча');
  await click('#cancel');
  await click('#bell');
  assert(await evaluate(exists('.menu[open] .alert-card.climate')));
  assert(!(await evaluate(exists('.menu[open] .alert-card.available'))));
  await click('.menu .quiet');
  await go('settings');
  await click('#largeText');
  await check(exists('html.large'), 'large text');
  await send('Emulation.clearDeviceMetricsOverride');
  await mkdir(downloads);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }, null);
  await clickLabel('Экспортировать');
  const filename = await until(async () => (await readdir(downloads)).find(name => name.endsWith('.json')), 'backup download');
  const backup = await readFile(join(downloads, filename));
  const parsed = JSON.parse(backup.toString());
  assert.equal(parsed.pets.length, 3);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.settings.feedId, feedId);
  assert.equal(parsed.settings.largeText, true);
  assert(parsed.photos.some(([id]) => id === parsed.settings.coverId));
  assert.equal(parsed.events.length, 7);
  assert.equal(parsed.reminders[0].done, true);
  assert.equal(parsed.reminders.length, 2);
  assert.deepEqual(parsed.reminders[1].repeat, { every: 3, until: next, completed: [today] });
  assert.equal(parsed.terraria.length, 2);
  assert.equal(parsed.album.length, 2);
  assert.equal(parsed.stock.length, 4);
  assert.equal(parsed.growth.length, 1);
  assert(parsed.photos.some(([, source]) => source === 'data:image/png;base64,' + image));
  assert(parsed.photos.some(([, source]) => source === 'data:image/png;base64,' + image2));
  assert.equal(parsed.record, record);
  await check(includes('Полный экспорт ·'), 'full export timestamp');
  await check(includes('Изменений · 0'), 'full export counter');
  await go(passport);
  await clickLabel('Экспорт питомца');
  const petFile = await until(async () => (await readdir(downloads)).find(name => name.startsWith('SpiderKeeper-pet-') && name.endsWith('.json')), 'individual download');
  const singleBytes = await readFile(join(downloads, petFile));
  const single = JSON.parse(singleBytes.toString());
  assert.equal(single.pets.length, 1);
  assert.equal(single.pets[0].name, 'Рыжик обновлён');
  assert.equal(single.album.length, 2);
  assert.equal(single.growth.length, 1);
  assert.equal(single.feeds.length, 0);
  assert.equal(single.terraria.length, 0);
  assert.equal(single.record, 0);
  assert(single.photos.length >= 2 && single.photos.every(([id]) => single.album.some(photo => [photo.originalId, photo.thumbId].includes(id))));
  await go('settings');
  const importCopy = async bytes => {
    await clickLabel('Импортировать');
    await file('backup', 'backup.json', bytes.toString('base64'), 'application/json');
    await submit();
  };
  await importCopy(singleBytes);
  await importCopy(backup);
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 3);

  await go('settings');
  await click('#largeText');
  await check('!document.documentElement.classList.contains("large")', 'normal text');
  await check('Boolean(navigator.serviceWorker.controller)', 'service worker control');
  await until(() => registrationId, 'service worker registration ID');
  await evaluate(`navigator.serviceWorker.addEventListener('message', e => { window.pushNotice = e.data; })`);
  await send('ServiceWorker.deliverPushMessage', { origin: new URL(url).origin, registrationId,
    data: JSON.stringify({ date: next, time: '09:30', rules: [today + '/3'] }) });
  await check('window.pushNotice?.options?.body === "Проверить поилку · Джипи"', 'local reminder text from a Web Push event');
  assert.equal(await evaluate('window.pushNotice.options.data.route'), 'care//' + next);
  await go('care//' + next);
  assert(await evaluate(exists(dayButton(next) + '[aria-pressed=true]')));
  assert(await evaluate(includes('Проверить поилку')));
  await go('settings');
  await evaluate(`(() => {
    window.pushCalls = [];
    Object.defineProperty(Notification, 'permission', { value: 'granted', configurable: true });
    Notification.requestPermission = async () => 'granted';
    const original = window.fetch;
    window.fetch = async (url, opts) => {
      if (!String(url).startsWith('https://spiderkeeper-push.')) return original(url, opts);
      pushCalls.push({ path: new URL(url).pathname, body: JSON.parse(opts.body || '{}') });
      return Response.json({key: 'B'.repeat(87)});
    };
    let active;
    PushManager.prototype.subscribe = async () => active = {
      endpoint: 'https://web.push.apple.com/test', unsubscribe: async () => {active = undefined;}
    };
    PushManager.prototype.getSubscription = async () => active;
  })()`);
  await clickLabel('Подключить');
  await value('code', 'fake-test-code');
  await submit();
  await clickLabel('Проверить уведомления');
  await check('pushCalls.at(-1)?.path === "/test"', 'test notification request');
  const uploaded = await evaluate('pushCalls.find(x => x.path === "/sync").body.schedule');
  assert.deepEqual(uploaded, [{ date: today, time: '09:30', repeat: { every: 3, until: next, completed: [today] } }]);
  await go('home');
  assert(!(await evaluate(exists('.plan > .tasks .task'))));
  assert(await evaluate(exists('.upcoming[open] .task')));
  assert(await evaluate(includes('Проверить поилку')));
  assert(await evaluate(includes('27 °C') + ' && ' + includes('Выше 24 °C')));
  await click('.shortcut-grid button:nth-child(2)');
  assert.equal(await evaluate('document.querySelector("#form [name=type]").value'), 'Вода');
  await click('#cancel');
  await go('care//' + next);
  await clickLabel('Готово');
  await check('pushCalls.at(-1).body.schedule?.[0].repeat.completed.length === 2', 'push schedule update');
  await clickLabel('Вернуть');
  await check('pushCalls.at(-1).body.schedule?.[0].repeat.completed.length === 1', 'push schedule undo');
  await go('settings');
  await clickLabel('Отключить');
  await check('pushCalls.at(-1).path === "/remove" && !localStorage.getItem("spiderkeeper_push_v1")', 'disconnect');
  await reopen();
  const manifest = await evaluate('fetch("./manifest.webmanifest").then(r => r.json())');
  assert.equal(manifest.display, 'standalone');
  assert.equal(new URL(manifest.start_url, url).href, url);
  assert.equal(new URL(manifest.scope, url).href, url);
  for (const [path, size] of [['icons/apple-touch-icon.png', 180], ['icons/icon-192.png', 192], ['icons/icon-512.png', 512]]) {
    assert.equal(await evaluate('fetch(' + text(path) +
      ').then(r => r.blob()).then(createImageBitmap).then(image => image.width + "x" + image.height)'), size + 'x' + size);
  }

  for (const width of [320, 375, 390, 430, 768, 1280]) {
    const mobile = width < 800;
    await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile });
    for (const route of ['home', 'round', 'pets', passport, passport + '/compare', 'care', 'game', 'settings', 'terraria', ...terrariums, 'feeds', feed, 'analytics',
      'guide', 'guide/kinds', 'guide/signs', 'guide/molt', 'guide/food', 'guide/chromatopelma-cyaneopubescens']) {
      await go(route);
      assert(await evaluate('document.documentElement.scrollWidth <= ' + width), route + ' overflow at ' + width);
      await evaluate('document.documentElement.classList.add("large")');
      assert(await evaluate('document.documentElement.scrollWidth <= ' + width), route + ' large text overflow at ' + width);
      await evaluate('document.documentElement.classList.remove("large")');
      assert.equal(await evaluate('getComputedStyle(document.querySelector("nav")).position'), mobile ? 'fixed' : 'static');
    }
    if (process.env.SPIDERKEEPER_SCREENSHOT_DIR) {
      await go('home');
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.SPIDERKEEPER_SCREENSHOT_DIR, 'spiderkeeper-' + width + '.png'), Buffer.from(data, 'base64'));
      if (width === 390) {
        for (const [area, path] of [['album', passport], ['terrarium', terrariums[0]], ['feeds', feed], ['pets','pets'],
          ['analytics','analytics'], ['care','care'], ['settings','settings'], ['game','game'], ['stock','feeds'], ['terraria','terraria']]) {
          await go(path);
          const screenshot = await send('Page.captureScreenshot', { format: 'png' });
          await writeFile(join(process.env.SPIDERKEEPER_SCREENSHOT_DIR, 'spiderkeeper-' + area + '.png'), Buffer.from(screenshot.data, 'base64'));
        }
      }
    }
  }

  await evaluate('caches.open("spiderkeeper-stage002-1").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage003-1").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage004-2").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage008-3").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage007-3").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage006-3").then(() => true)');
  await evaluate('caches.open("spiderkeeper-stage005-3").then(() => true)');
  workerVersion = '4';
  await go('settings');
  await clickLabel('Проверить обновления');
  await check(includes('Доступно обновление SpiderKeeper'), 'waiting update');
  await clickLabel('Импортировать');
  await click('#update button');
  await sleep(200);
  assert(await evaluate('document.querySelector("#dialog").open'));
  assert(await evaluate(includes('Доступно обновление SpiderKeeper')));
  await click('#cancel');
  await clickLabel('Обновить');
  await check(exists('#nav [aria-current="page"]'), 'updated application');
  await check('caches.keys().then(keys => keys.includes("spiderkeeper-stage009-4") && !keys.includes("spiderkeeper-stage009-3") && !keys.includes("spiderkeeper-stage008-3") && !keys.includes("spiderkeeper-stage007-3") && !keys.includes("spiderkeeper-stage006-3") && !keys.includes("spiderkeeper-stage005-3") && !keys.includes("spiderkeeper-stage004-2") && !keys.some(key => /^spiderkeeper-stage00[234]-1$/.test(key)))',
    'versioned cache cleanup');

  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Page.navigate', { url: url + '?offline=1#home' });
  await check(includes('Без сети'), 'offline shell navigation');
  await check(includes('Последние события') + ' && ' + includes('Линька завершена'), 'offline journal and data');
  await check('document.querySelector(".hero img")?.naturalWidth === 512', 'offline custom cover');
  await check(exists('.alert-card.available'), 'offline chosen food');
  await click('.upcoming .task');
  await check('!' + includes('Проверить поилку'), 'offline completion from home');
  await go('care/1');
  await reopen();
  await check(exists('.reminders .done'), 'offline series survives restart');
  await go('pets');
  await evaluate('[...document.querySelectorAll(".collection-card")].find(card => card.innerText.includes("Рыжик")).scrollIntoView({block:"center"})');
  await check('Boolean([...document.images].find(img => img.alt === "Фото питомца Рыжик обновлён" && img.naturalWidth === 320))', 'offline photo');
  await go('game');
  await check('Number(document.querySelectorAll(".game-stats strong")[2].textContent) === ' + record, 'offline game record');
  await go('guide/kinds');
  await reopen();
  await check(exists('.guide-tile'), 'guide offline');
  assert.equal(await evaluate('Promise.all([...document.querySelectorAll(".guide-tile img")].map(img=>{img.loading="eager";return img.decode()})).then(images=>images.length)'), 24);
  await go('guide/signs');
  await click('.observations details:nth-child(4) summary');
  await check(includes('Не переворачивайте'), 'molt safety advice offline');

  await go(terrariums[1]);
  await clickLabel('Записать измерение');
  await value('temperature', '23');
  await value('note', 'Без интернета');
  await submit();
  assert(await evaluate(includes('Без интернета')));

  async function fresh() {
    const { browserContextId } = await send('Target.createBrowserContext', {}, null);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId }, null);
    await attach(targetId);
  }
  await fresh();
  await send('Page.navigate', { url: url + '#settings' });
  await check(exists('#nav [aria-current]'), 'fresh context startup');
  await importCopy(backup);
  await go('home');
  await check('document.querySelector(".hero img")?.naturalWidth === 512', 'custom cover restored');
  assert(await evaluate(exists('html.large .available')));
  await click('.camera');
  await value('coverSource', '');
  await submit();
  assert(!(await evaluate(exists('.hero .media-slot'))));
  await clickLabel('Выбрать корм');
  await value('feedId', '');
  await submit();
  assert(!(await evaluate(exists('.available'))));
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 3);
  await evaluate('[...document.querySelectorAll(".collection-card")].find(card => card.innerText.includes("Рыжик")).scrollIntoView({block:"center"})');
  await check('Boolean([...document.images].find(img => img.alt === "Фото питомца Рыжик обновлён" && img.naturalWidth === 320))', 'photo restored in new context');
  await go('care');
  assert(await evaluate(includes('Исходная вода')));
  assert(await evaluate(includes('Кормление прошло')));
  assert(await evaluate(includes('Линька завершена')));
  await check(exists('.items .done'), 'completed reminders restored');
  await go('care/1');
  await clickLabel('Сегодня');
  assert(await evaluate(exists('.reminders .done')));
  await clickLabel('Изменить серию');
  await value('repeat', 'monthly');
  await value('until', '');
  await submit();
  await check(includes('Ежемесячно'), 'edit restored series');
  await clickLabel('Изменить серию');
  await clickLabel('Остановить серию');
  await submit();
  assert(await evaluate(exists('.reminders .done')));
  assert(!(await evaluate(includes('Ежемесячно'))));
  await clickLabel('Изменить');
  await clickLabel('Удалить напоминание');
  await submit();
  assert(!(await evaluate(includes('Проверить поилку'))));
  await go(terrariums[1]);
  assert(await evaluate(includes('Текущий питомец · Рыжик обновлён')));
  await go(terrariums[0]);
  assert(await evaluate(includes('Убрали грунт')));
  assert(await evaluate(includes('27 °C')));
  await go(feed);
  assert(await evaluate(includes('Остаток · 4 шт.')));
  await go(passport);
  assert.equal(await evaluate('document.querySelectorAll(".album-item").length'), 2);
  assert.equal(await evaluate('document.querySelectorAll(".chart-point").length'), 5);
  await go('settings');
  await importCopy(Buffer.from(legacy));
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 3);
  await go('settings');
  const conflict = JSON.parse(legacy);
  conflict.pets[0].name = 'Джипи из другой копии';
  conflict.events[0].note = 'Линька из другой копии';
  const conflicting = Buffer.from(JSON.stringify(conflict));
  await importCopy(conflicting);
  await importCopy(conflicting);
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 4);
  await go('care');
  assert(await evaluate(includes('Исходная линька')));
  assert(await evaluate(includes('Линька из другой копии')));
  await go('settings');
  await clickLabel('Импортировать');
  await file('backup', 'invalid.json', Buffer.from('{"pets":{}}').toString('base64'), 'application/json');
  await click('#submit');
  await check('!document.querySelector("#form-error").hidden', 'invalid backup rejected');
  await click('#cancel');
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".pet-card").length'), 4);
  await fresh();
  await send('Page.navigate', { url: url + 'styles.css' });
  await check('location.pathname.endsWith("/styles.css")', 'legacy fixture origin');
  const key = 'image/png:' + createHash('sha256').update(Buffer.from(image, 'base64')).digest('hex');
  const stage2 = {
    pets: [{ id: 'existing', name: 'Питомец этапа 002', scientific: '', species: 'Вид неизвестен', sex: 'unknown',
      stage: '', acquired: '', size: '4 см', lastMolt: '', lastFeeding: '', notes: '', photoId: key, history: [] }],
    events: [{ id: 'stage2-event', petId: 'existing', type: 'Линька', date: '2026-10-11',
      time: '', detail: '', note: 'Исходная запись этапа 002' }],
    reminders: [], settings: { motion: false }
  };
  await evaluate('new Promise((resolve, reject) => {' +
    'const r=indexedDB.open("spiderkeeper",1); r.onupgradeneeded=()=>{r.result.createObjectStore("journal"); r.result.createObjectStore("photos");};' +
    'r.onerror=()=>reject(r.error); r.onsuccess=()=>{const db=r.result; const tx=db.transaction(["journal","photos"],"readwrite");' +
    'tx.objectStore("journal").put(' + text(stage2) + ',"data");' +
    'tx.objectStore("photos").put(new Blob([Uint8Array.from(atob(' + text(image) + '), c=>c.charCodeAt(0))],{type:"image/png"}),' + text(key) + ');' +
    'tx.oncomplete=()=>{db.close(); localStorage.setItem("spiderkeeper_game_record","80"); resolve(true);};tx.onabort=()=>reject(tx.error);};})');
  await send('Page.navigate', { url: url + '#pets/existing' });
  await check(includes('Исходная запись этапа 002'), 'v2 IndexedDB migration');
  await evaluate('document.querySelector(".album-item").scrollIntoView({block:"center"})');
  await check('Boolean(document.querySelector(".album-item img")?.naturalWidth)', 'migrated full picture');
  await go('game');
  assert(await evaluate(includes('80')));
  await go('settings');
  const oldExport = { format: 'spiderkeeper', version: 2, ...stage2, photos: [[key, 'data:image/png;base64,' + image]], record: 80 };
  await importCopy(Buffer.from(JSON.stringify(oldExport)));
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".collection-card").length'), 1);
  await go('settings');
  const alternate = {
    ...oldExport, pets: [{ ...stage2.pets[0], id: 'alternate', name: 'Не должен появиться', photoId: 'different' }],
    events: [], photos: [['different', 'data:image/png;base64,' + image2]]
  };
  await evaluate("globalThis.originalPut = IDBObjectStore.prototype.put;" +
    "IDBObjectStore.prototype.put = function (...args) { if (this.name === 'journal') throw new DOMException('Test quota exceeded','QuotaExceededError'); return originalPut.apply(this,args); };");
  await clickLabel('Импортировать');
  await file('backup', 'quota.json', Buffer.from(JSON.stringify(alternate)).toString('base64'), 'application/json');
  await click('#submit');
  await check(includes('Недостаточно места'), 'quota simulation');
  await click('#cancel');
  await evaluate('IDBObjectStore.prototype.put = originalPut');
  assert.deepEqual(await evaluate('import("./storage.js").then(m=>m.openJournal()).then(j=>j.snapshot()).then(s=>[s.data.pets.length,s.photos.size])'), [1, 1]);

  await clickLabel('Импортировать');
  alternate.photos[0][1] = 'data:image/png;base64,iVBORw0KGgo=';
  await file('backup', 'badphoto.json', Buffer.from(JSON.stringify(alternate)).toString('base64'), 'application/json');
  await click('#submit');
  await check(includes('повреждённое изображение'), 'damaged image is rejected');
  await click('#cancel');

  await go('pets/existing');
  await clickLabel('Архивировать');
  await submit();
  await go('pets');
  assert.equal(await evaluate('document.querySelectorAll(".collection-card").length'), 0);
  await filter('Активные или архивные', 'archive');
  assert.equal(await evaluate('document.querySelectorAll(".collection-card").length'), 1);
  await go('pets/existing');
  await clickLabel('Удалить карточку');
  await submit();
  await check('location.hash === "#pets"', 'deleted archived record');
  assert.deepEqual(await evaluate('import("./storage.js").then(m=>m.openJournal()).then(j=>j.snapshot()).then(s=>[s.data.pets.length,s.photos.size])'), [0, 0]);

  await go('home');
  await click('.hero button.quiet');
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#fields input,#fields select,#fields textarea")].filter(el=>el.checkVisibility()).map(el=>el.name)'), ['name']);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#fields :required")].map(el=>el.name)'), ['name']);
  await value('name', '   ');
  await click('#submit');
  await check(exists('#form-error:not([hidden])'), 'reject blank name');
  await value('name', 'Паук №1');
  await submit();
  await check(exists('.passport-panels'), 'open new passport');
  await reopen();
  assert.equal(await evaluate('document.querySelector("h1").textContent'), 'Паук №1');
  const readPet = () => evaluate('import("./storage.js").then(m=>m.openJournal()).then(j=>j.read()).then(data=>data.pets[0])');
  const minimal = await readPet();
  assert.equal(minimal.sex, 'unknown');
  assert.equal(minimal.confidence, 'unknown');
  assert.equal(minimal.sizeCm, null);
  for (const key of ['species','scientific','age','maturity','acquired','lastFeeding','lastMolt','photoId']) assert.equal(minimal[key], '');
  await clickLabel('Изменить');
  await click('.pet-fields:has([name=species]) summary');
  await value('species', 'Птицеед');
  await click('.pet-fields:has([name=species]) summary');
  await submit();
  await reopen();
  const updated = await readPet();
  assert.equal(updated.id, minimal.id);
  assert.equal(updated.species, 'Птицеед');
  assert.equal(updated.name, minimal.name);
  assert.equal(updated.history.length, 2);

  const journalData = () => evaluate('import("./storage.js").then(m=>m.openJournal()).then(j=>j.read())');
  await clickLabel('Кормление');
  await value('detail', 'Саранча');
  await click('[name=scheduleMeal]');
  await value('feedingDays', '3');
  await value('feedingTime', '13:15');
  await submit();
  assert.equal((await journalData()).reminders[0].date, next);
  await check(includes('Поел · сегодня'), 'meal status');
  await click('.plan-link');
  await value('feedingDays', '5');
  await submit();
  assert.equal((await journalData()).reminders[0].feedingDays, 5);
  await click('.pet-guide a:last-child');
  await check(exists('#content button.secondary'), 'open plan from guide');
  await click('#content button.secondary');
  await click('[name=pause]');
  await submit();
  assert.equal((await journalData()).reminders[0].paused, true);
  await go('home');
  await check('!' + exists('.upcoming .task'), 'paused task hidden');
  await go('pets/' + minimal.id);
  await check(includes('Кормление на паузе'), 'paused status');
  await click('.plan-link');
  await click('[name=pause]');
  await submit();
  assert.equal((await journalData()).reminders[0].paused, false);
  await go('home');
  await click('.upcoming .task');
  assert.equal(await evaluate('document.querySelector("[name=petId]").value'), minimal.id);
  await value('type', 'Отказ от корма');
  await submit();
  assert.equal((await journalData()).reminders.length, 1);
  await go('pets');
  await check(includes('Отказ от корма'), 'refusal visible');
  await clickLabel('Добавить паука');
  await value('name', 'Паук №2');
  await submit();
  await go('feeds');
  await clickLabel('Добавить корм');
  await value('name', 'Саранча');
  await value('initial', '3');
  await submit();
  const batchFeed = (await journalData()).feeds[0].id;
  await go('pets');
  await clickLabel('Массовый уход');
  await click('#submit');
  await check(includes('Выберите хотя бы одного питомца'), 'block empty selection');
  await click('.batch-pets button');
  await click('.batch-kind button:last-child');
  await value('feed', batchFeed);
  await click('[name=debit]');
  await value('count', '2');
  await evaluate('document.querySelector("[name=count]").dispatchEvent(new Event("input",{bubbles:true}))');
  await check(includes('Всего к списанию · 4 шт.'), 'aggregate debit preview');
  const beforeBatch = await journalData();
  await click('#submit');
  await check(includes('На складе недостаточно'), 'reject whole batch');
  assert.deepEqual(await journalData(), beforeBatch);
  await value('count', '1');
  await submit();
  await click('#status button');
  await check(includes('Действие отменено.'), 'batch undo');
  assert.deepEqual(await journalData(), beforeBatch);
  await clickLabel('Массовый уход');
  await click('.batch-pets button');
  await click('.batch-kind button:last-child');
  await value('feed', batchFeed);
  await click('[name=debit]');
  await value('count', '1');
  await submit();
  const batch = await journalData();
  assert.equal(batch.events.length, beforeBatch.events.length + 2);
  assert.equal(new Set(batch.events.slice(-2).map(row => row.petId)).size, 2);
  assert.deepEqual(batch.stock.slice(-2).map(row => row.eventId), batch.events.slice(-2).map(row => row.id));
  assert.equal(batch.stock.reduce((sum, row) => sum + row.delta, 0), 1);
  assert.equal(batch.reminders.length, 1);
  assert.equal(batch.reminders[0].feedingDays, 5);
  assert.equal(batch.reminders[0].time, '13:15');
  await click('#nav .add');
  await evaluate('[...document.querySelectorAll(".menu .menu-row")].find(el=>el.textContent==="Массовый уход").click()');
  await click('.batch-pets button');
  await click('.batch-pets [name=batchPet]');
  await submit();
  await reopen();
  const water = await journalData();
  assert.equal(water.events.length, batch.events.length + 1);
  assert.equal(water.events.at(-1).type, 'Вода');
  assert.deepEqual(water.stock, batch.stock);
  assert.deepEqual(water.reminders, batch.reminders);
  await click('.plan-link');
  await click('[name=scheduleMeal]');
  await submit();
  assert.equal((await journalData()).reminders.length, 0);

  await go('settings');
  await click('.guide-entry');
  await check(exists('.guide-banner'), 'open guide from settings');
  await click('.guide-banner');
  await check(exists('.guide-grid'), 'open library');
  await evaluate('const filter=document.querySelector(".filter-search input");filter.value="альбопилосус";filter.dispatchEvent(new Event("input"));true');
  assert.equal(await evaluate('document.querySelectorAll(".guide-tile").length'), 1);
  await click('.guide-tile');
  await check(exists('.guide-species'), 'species details');
  await click('.guide-species button');
  await value('name', 'Пушок');
  await submit();
  await check(exists('.pet-guide'), 'species in passport');
  const chosen = (await journalData()).pets.find(pet => pet.name === 'Пушок');
  assert.equal(chosen.scientific, 'Tliltocatl albopilosus');
  assert.equal(chosen.sizeCm, null);
  assert.equal(chosen.confidence, 'unknown');
  await click('.pet-guide a');
  await check(exists('.guide-species'), 'matching species');
  await go('pets');
  await clickLabel('Добавить паука');
  await value('name', 'Уголёк');
  await click('.pet-fields:has([name=species]) summary');
  await evaluate('const picker=document.querySelector("#fields [type=search]");picker.value="pulchra";picker.dispatchEvent(new Event("input"));true');
  await click('.species-options button');
  await submit();
  assert.equal((await journalData()).pets.find(pet => pet.name === 'Уголёк').scientific, 'Grammostola pulchra');

  await go('home');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await click('.start-walk');
  await check(exists('.walk-next'), 'start round offline');
  const beforeWalk = await journalData();
  await click('.walk [data-type="Вода"]');
  await click('.walk [data-type="Кормление"]');
  await evaluate('document.querySelector(".walk select").selectedIndex=1;document.querySelector(".walk select").dispatchEvent(new Event("change"))');
  await click('.walk-feeding input[type=checkbox]');
  await evaluate('document.querySelector(".walk [name=count]").value=2');
  await click('.walk-next');
  await check(includes('На складе недостаточно'), 'round shortage');
  assert.deepEqual(await journalData(), beforeWalk);
  await evaluate('document.querySelector(".walk [name=count]").value=1');
  await click('.walk-next');
  await check(includes('Обход · 2 из 4'), 'round saved');
  await click('#status button');
  await check(includes('Обход · 1 из 4'), 'undo step and return to pet');
  assert.deepEqual(await journalData(), beforeWalk);
  await click('.walk [data-type="Вода"]');
  await click('.walk [data-type="Кормление"]');
  await evaluate('document.querySelector(".walk select").selectedIndex=1;document.querySelector(".walk select").dispatchEvent(new Event("change"))');
  await click('.walk-feeding input[type=checkbox]');
  await click('.walk-next');
  await check(includes('Обход · 2 из 4'), 'round re-saved');
  await go('home');
  await reopen();
  await check(includes('Продолжить обход'), 'resume from home');
  await click('.start-walk');
  await check(includes('Обход · 2 из 4'), 'resume progress');
  await click('.walk [data-type="Кормление"]');
  await click('.walk [data-type="Отказ от корма"]');
  await click('.walk-next');
  await check(includes('Обход · 3 из 4'), 'refusal');
  await click('.walk [data-type="Подготовка к линьке"]');
  await click('.walk-next');
  await check(includes('Обход · 4 из 4'), 'premolt');
  await click('.walk-next');
  await check(exists('.walk-stats'), 'round summary');
  const afterWalk = await journalData();
  assert.equal(afterWalk.stock.length, beforeWalk.stock.length + 1);
  assert.deepEqual(afterWalk.events.slice(beforeWalk.events.length).map(row => row.type),
    ['Кормление', 'Вода', 'Отказ от корма', 'Подготовка к линьке']);
  await click('.walk .primary');
  await check(exists('.start-walk'), 'finished');
  assert.equal((await journalData()).round, undefined);
  await check(exists('.today-notes'), 'personal observations');
  await click('.today-note');
  await check(exists('.personal-note'), 'passport observation');
  await go('home');
  await check(exists('.backup-prompt'), 'backup reminder');
  await click('.home-config');
  for (const key of ['walk','food','tasks','shortcuts','links','climate','recent','molts']) await click('#fields [name='+key+']');
  await submit();
  await reopen();
  await check(exists('.home-config'), 'customization still accessible');
  assert.equal(await evaluate('document.querySelectorAll(".start-walk,.plan,.alerts,.summary-links,.shortcuts,.home-terra,.home-molts").length'), 0);
  await click('.home-config');
  await clickLabel('Показать всё');
  await submit();
  await check(exists('.start-walk'), 'reset dashboard');
  await go('settings');
  await click('.undo-last');
  await check(includes('Действие отменено.'), 'undo via settings');
  await go('home');
  assert.equal(await evaluate(exists('.start-walk')), false);
  await click('.home-config');
  await clickLabel('Показать всё');
  await submit();
  await go('pets');
  await filter('Вид списка', 'rows');
  await reopen();
  await check(exists('.compact .care-metrics'), 'view mode restored');
  await check(includes('сегодня'), 'care recency');
  await go('home');
  await click('.home-config');
  await click('#fields [name=walk]');
  await submit();
  await evaluate('import("./storage.js").then(async m=>{const other=await m.openJournal();await other.change(d=>{d.settings.motion=!d.settings.motion})})');
  await click('#status button');
  await check(includes('Отмена недоступна'), 'protect changes in another window');
  assert.equal(await evaluate(exists('.start-walk')), false);
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  await fresh();
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(globalThis,'indexedDB',{value:undefined});" });
  await send('Page.navigate', { url: url + '#pets' });
  await check(includes('Не удалось открыть хранилище'), 'IndexedDB unavailable');
  await clickLabel('Добавить паука');
  assert(!(await evaluate('document.querySelector("#dialog").open')));
  assert.deepEqual(runtimeErrors, []);
  console.log('Passed: undo, individual export and backup counters, home customization, compact cards, offline rounds, rollback, resume, personal observations, offline species guide, passport autofill, feeding pause, service worker push, simulated pairing and schedule sync, dashboard, calendar, recurring reminders, v1, live IndexedDB v2 migration, v2/v3 import, album/molt/placement/feed/chart UI, XSS-safe text, offline writes, game, all viewport widths, update/cache cleanup, storage unavailable and quota rollback.');
} finally {
  socket?.close();
  browser.kill();
  server.closeAllConnections();
  server.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => {});
}
