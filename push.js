import { button, h, muted, panel } from './ui.js';

const storageKey = 'spiderkeeper_push_v1';
const defaultServer = 'https://spiderkeeper-push.spiderkeeper-push.workers.dev';
function saved() {
  try { return JSON.parse(localStorage.getItem(storageKey)); }
  catch { return null; }
}

export function scheduleFor(rows) {
  return rows.filter(row => !row.paused && row.time && !row.done).map(({ date, time, repeat }) =>
    ({ date, time, ...(repeat && { repeat: { every: repeat.every, until: repeat.until, completed: repeat.completed } }) }));
}

async function request(device, path, body) {
  const response = await fetch(defaultServer + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000),
    headers: body ? { Authorization: 'Bearer ' + device.token, 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body)
  });
  if (response.status === 401) throw new Error('Проверьте код подключения или подключите устройство заново.');
  if (!response.ok) throw new Error('Сервер уведомлений не принял запрос. Проверьте подключение.');
  return response.json();
}

export function setupNotifications({ read, control, showForm, notice, redraw }) {
  let status = '', lastSync = '', waiting = false, pending = Promise.resolve();
  const enabled = () => 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
  const explain = error => error.name === 'TypeError' || error.name === 'TimeoutError'
    ? 'Нет связи с сервером. Проверьте адрес и интернет.' : error.message;
  async function upload(device, registration, code) {
    if (Notification.permission !== 'granted') throw new Error('Разрешите уведомления в настройках устройства.');
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('Подключите уведомления заново.');
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const schedule = scheduleFor((await read()).reminders);
    const signature = JSON.stringify([device.token, subscription.endpoint, zone, schedule]);
    if (!code && signature === lastSync) return;
    const result = await request(device, '/sync', { code, subscription, zone, schedule });
    waiting = result.ready === false;
    lastSync = signature;
  }
  function sync(force = false) {
    if (!saved() || !enabled()) return;
    pending = pending.then(async () => {
      const device = saved();
      if (!device) return;
      try {
        if (force) lastSync = '';
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration) throw new Error('Ожидаем готовности приложения.');
        await upload(device, registration);
        status = '';
      } catch (error) { status = explain(error); }
      redraw();
    });
    return pending;
  }
  function connect() {
    const code = control('code', 'Код подключения', '', { type: 'password', autocomplete: 'off', required: true });
    code.classList.add('wide');
    const fields = [code, h('small', { class: 'wide' },
      'Сервер получает подписку, часовой пояс и расписание. Названия задач и питомцев остаются здесь и видны в уведомлениях.')];
    showForm('Уведомления на этом устройстве', fields, async input => {
      if (await Notification.requestPermission() !== 'granted') throw new Error('Разрешите уведомления в настройках устройства.');
      const device = { token: crypto.randomUUID() };
      let subscription, created = false;
      try {
        const { key } = await request(device, '/key');
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration?.active) throw new Error('Дождитесь готовности приложения и повторите.');
        subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
          subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
          created = true;
        }
        localStorage.setItem(storageKey, JSON.stringify(device));
        try { await upload(device, registration, input.get('code').trim()); }
        catch (error) {
          localStorage.removeItem(storageKey);
          throw error;
        }
        status = '';
        return 'Уведомления подключены.';
      } catch (error) {
        if (created) await subscription.unsubscribe().catch(() => {});
        throw new Error(explain(error));
      }
    }, 'Подключить');
  }
  async function disable() {
    try {
      await pending;
      const device = saved();
      if (!device) return;
      await request(device, '/remove', {});
      localStorage.removeItem(storageKey);
      lastSync = status = '';
      const registration = await navigator.serviceWorker.getRegistration();
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
      notice('Уведомления отключены.');
    } catch (error) { notice(explain(error)); }
    redraw();
  }
  function view(rows) {
    const device = saved();
    const count = scheduleFor(rows).length;
    const blocked = enabled() && Notification.permission === 'denied';
    return panel('Уведомления', [
      muted(!enabled() ? 'На iPhone откройте приложение с экрана «Домой» в iOS 16.4 или новее. В этом окне Web Push недоступен.'
        : blocked ? 'Разрешите уведомления в настройках устройства.'
        : device ? (status || 'Подключено · расписаний со временем — ' + count)
        : 'Задайте время в напоминании. Уведомление придёт, даже если приложение закрыто.'),
      device && status && muted('Пока изменения не отправлены, действует прежнее расписание.'),
      device && waiting && muted('Планировщик не отвечает. Уведомления могут задержаться.'),
      h('div', { class: 'actions' }, device ? [
        status || waiting ? button('Повторить', () => sync(true)) : button('Проверить уведомления', async () => {
          try { await request(device, '/test', {}); notice('Проверка отправлена. Посмотрите уведомления устройства.'); }
          catch (error) { notice(explain(error)); }
        }),
        button('Отключить', disable, 'quiet')
      ] : enabled() && !blocked && button('Подключить', connect, 'primary', 'bell'))
    ]);
  }
  window.addEventListener('online', () => sync(true));
  setInterval(() => { if ((status || waiting) && navigator.onLine) sync(true); }, 60000);
  return { view, sync, connected: () => Boolean(saved()) && enabled() && Notification.permission === 'granted' };
}
