import { LEGACY_KEY, createBackup, openJournal, parseBackup, readLegacy, storeBackup, uid } from './storage.js';
import { button, careView, displayDate, empty, h, heading, homeView, icon, link, localStamp, muted, sections } from './ui.js';
import { mountGame, paintHero } from './game.js';
import { setupPwa } from './pwa.js';
import { setupNotifications } from './push.js';
import { changeReminder, clock, day, isDate, migrate, reminderDate, reschedule, toggleReminder } from './model.js';
import { mediaScope } from './media.js';
import { collectionView, comparisonView, editPet, passportView, pathFor } from './collection.js';
import { analyticsView, environmentPanel, growthPanel, terrariumStats } from './analytics.js';
import { eventEditor } from './care.js';
import { feedView } from './feed.js';
import { assign, environmentAlerts, environmentSummary, measurement, terrariaView, terrariumView } from './terraria.js';
import { ru } from './strings.js';

const $ = id => document.getElementById(id);
const screen = $('screen');
const dialog = $('dialog');
const form = $('form');
const status = $('status');
const storageError = $('storage-error');
const RECORD_KEY = 'spiderkeeper_game_record';
const filters = { pet: '', day: '', month: new Date() };
const collectionFilters = { query: '', sex: '', maturity: '', species: '', order: 'name', mode: 'cards', availability: 'active' };
let data = migrate({ pets: [], events: [], reminders: [], settings: { motion: true } });
let journal;
let route;
let gameCleanup;
let saveForm;
let busy = false;
let readingVersion = 0;
let record = readRecord();
let statusTimer;
const scopes = new Set();

function readRecord() {
  try {
    const value = Number(localStorage.getItem(RECORD_KEY));
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch { return 0; }
}
function saveRecord(value) {
  record = Math.max(value, readRecord(), record);
  localStorage.setItem(RECORD_KEY, String(record));
}

function notice(message) {
  clearTimeout(statusTimer);
  status.textContent = message;
  status.hidden = false;
  statusTimer = setTimeout(() => { status.hidden = true; }, 3200);
}
const pwa = setupPwa({
  connection: $('connection'), update: $('update'), notice,
  canReload: () => !busy && !dialog.open
});
pwa.installAvailable.addEventListener('change', () => { if (route === 'settings') render(); });
const notifications = setupNotifications({
  control, showForm, notice, read: () => journal.read(),
  redraw() { if (route === 'settings' && !dialog.open && !busy) render(); }
});
let pendingRoute;
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type !== 'OPEN_REMINDER') return;
  if (dialog.open || busy) pendingRoute = data.route;
  else openReminder(data.route);
});
function openReminder(path) {
  if (path === route) {
    route = undefined;
    navigate();
  } else location.hash = path;
}

function errorMessage(error) {
  if (error?.name === 'QuotaExceededError') return 'Недостаточно места на устройстве. Уменьшите размер фото или освободите место.';
  if (error?.name === 'SyntaxError') return 'Не удалось прочитать JSON. Проверьте файл резервной копии.';
  return error?.message || 'Хранилище недоступно.';
}

const areas = { terraria: ru.terraria, feeds: ru.feeds, analytics: ru.analytics };
function currentRoute() {
  const hash = location.hash.slice(1);
  const area = hash.split('/')[0];
  return Object.hasOwn(sections, area) || Object.hasOwn(areas, area) ? hash : 'home';
}
function routeParts(path) {
  const [area, token, page] = path.split('/');
  try { return { area, id: decodeURIComponent(token || ''), page }; }
  catch { return { area, id: '', page: '' }; }
}
function readFile(key) {
  return journal ? journal.file(key) : Promise.resolve(undefined);
}
function newMediaScope() {
  const scope = mediaScope(readFile);
  const tracked = { picture: scope.picture, dispose() { scope.dispose(); scopes.delete(tracked); } };
  scopes.add(tracked);
  return tracked;
}
function makeAPI() {
  let media;
  return {
    control, showForm, commit, write, notice, uid, readFile, newMediaScope,
    picture: (...args) => { media ??= newMediaScope(); return media.picture(...args); },
    addEvent, editEvent, addPet: () => editPet(makeAPI()),
    move: pet => assign(data, makeAPI(), pet)
  };
}
function render() {
  if (gameCleanup) {
    gameCleanup();
    gameCleanup = undefined;
  }
  for (const scope of scopes) scope.dispose();
  const { area, id, page } = routeParts(route);
  const active = area === 'terraria' || area === 'feeds' || (area === 'analytics' && id) ? 'pets'
    : area === 'analytics' ? 'home' : area;
  document.documentElement.classList.toggle('reduce-motion', !data.settings.motion);
  for (const anchor of $('nav').children) {
    if (anchor.hash === '#' + active) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  }
  screen.replaceChildren();
  screen.setAttribute('aria-label', areas[area] || sections[area][0]);
  const api = makeAPI();
  const pet = data.pets.find(item => item.id === id);
  const terrarium = data.terraria.find(item => item.id === id);
  const unavailable = area => [link('К списку', area, 'quiet', 'left'), empty('Запись недоступна.')];
  switch (area) {
    case 'game':
      gameCleanup = mountGame(screen, {
        record, saveRecord, motion: data.settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches, notice
      });
      return;
    case 'home': {
      const reading = data.terraria.length ? h('div', { class: 'home-terra' }, data.terraria.slice(0, 3).map(item =>
        h('article', { class: 'stat' }, link(item.name, pathFor('terraria', item.id), 'quiet'), environmentSummary(data, item))))
        : empty('Добавьте террариум, чтобы видеть его параметры.');
      const alerts = data.terraria.flatMap(item => {
        const warnings = environmentAlerts(data, item);
        return warnings.length ? [link(item.name + ' · ' + warnings.join(' · '), pathFor('terraria', item.id), 'warning-link', 'arrow')] : [];
      });
      screen.append(...homeView(data, actions, reading, alerts));
      paintHero(screen.querySelector('.hero-art'));
      return;
    }
    case 'pets':
      screen.append(...(!id ? collectionView(data, api, collectionFilters) : !pet ? unavailable('pets')
        : page === 'compare' ? comparisonView(data, pet, api) : passportView(data, pet, api, growthPanel(data, pet, api))));
      return;
    case 'terraria':
      screen.append(...(!id ? terrariaView(data, api) : !terrarium ? unavailable('terraria')
        : page === 'stats' ? terrariumStats(data, terrarium) : terrariumView(data, terrarium, api, environmentPanel(data, terrarium))));
      return;
    case 'feeds': screen.append(...feedView(data, api, id)); return;
    case 'analytics': screen.append(...(id && !pet ? unavailable('pets') : analyticsView(data, api, pet))); return;
    case 'care': screen.append(...careView(data, actions, filters)); return;
    default: screen.append(...settingsView());
  }
}
function navigate() {
  if (route && location.hash === '#content') return;
  const next = currentRoute();
  if (next === route) return;
  route = next;
  const parts = routeParts(next);
  if (parts.area === 'care') {
    filters.pet = data.pets.some(pet => pet.id === parts.id) ? parts.id : '';
    filters.day = isDate(parts.page) ? parts.page : '';
    if (filters.day) filters.month = new Date(filters.day + 'T12:00:00');
  }
  render();
  window.scrollTo(0, 0);
  $('content').focus({ preventScroll: true });
}
async function refresh() {
  const version = ++readingVersion;
  const snapshot = await journal.read();
  if (version !== readingVersion) return;
  acceptWrite(snapshot);
}
async function commit(change) {
  if (!journal) throw new Error('Для сохранения нужно доступное хранилище IndexedDB.');
  acceptWrite(await journal.change(change));
}
function acceptWrite(next) {
  readingVersion++;
  data = next;
  notifications.sync();
  record = Math.max(record, readRecord(), data.gameRecord || 0);
}
async function write(change, message) {
  try {
    await commit(change);
    render();
    notice(message);
  } catch (error) { notice(errorMessage(error)); }
}
function addEvent(petId, type, date) { eventEditor(data, makeAPI(), petId, type, date); }
function editEvent(event) { eventEditor(data, makeAPI(), event.petId, event.type, event.date, event); }

function control(name, label, value = '', options = {}) {
  const { type = 'text', choices, ...attrs } = options;
  value ??= '';
  let input;
  if (choices) {
    input = h('select', { name, ...attrs }, choices.map(([key, text]) =>
      h('option', { value: key, selected: key === value }, text)));
  } else if (type === 'textarea') {
    input = h('textarea', { name, rows: 3, ...attrs }, value);
  } else {
    input = h('input', { name, type, ...attrs });
    if (type !== 'file') input.value = value;
  }
  return h('label', { class: type === 'textarea' || type === 'file' ? 'wide' : undefined },
    h('span', {}, label), input);
}

function showForm(title, inputs, submit, label = 'Сохранить') {
  if (busy) return;
  if (!journal) return notice('Локальное хранилище недоступно. Проверьте настройки браузера и обновите страницу.');
  $('dialog-title').textContent = title;
  $('fields').replaceChildren(...inputs);
  $('form-error').hidden = true;
  $('submit').textContent = label;
  saveForm = submit;
  if (!dialog.open) dialog.showModal();
}

function choicesForPets(optional) {
  return [
    ...(optional ? [['', 'Без привязки к пауку']] : []),
    ...data.pets.map(pet => [pet.id, pet.name + (pet.archived ? ' · архив' : '')])
  ];
}

function setCarePet(pet) {
  filters.pet = pet;
  route = pet ? pathFor('care', pet) : 'care';
  history.replaceState(null, '', '#' + route);
}

function editReminder(item) {
  const inCare = routeParts(route).area === 'care';
  const start = control('date', 'Дата', item?.date || (inCare && filters.day) || localStamp().slice(0, 10),
    { type: 'date', required: true });
  const every = item?.repeat?.every;
  const custom = every && ![1, 7, 14, 'monthly'].includes(every);
  const frequency = control('repeat', 'Повторять', custom ? 'custom' : String(every ?? ''), { choices: [
    ['', 'Не повторять'], ['1', 'Каждый день'], ['7', 'Каждую неделю'], ['14', 'Каждые две недели'],
    ['monthly', 'Каждый месяц'], ['custom', 'Свой интервал']
  ] });
  const interval = control('interval', 'Интервал в днях', custom ? every : 3,
    { type: 'number', min: 1, max: 365, step: 1, required: true });
  const end = control('until', 'До даты включительно', item?.repeat?.until, { type: 'date' });
  const preview = h('p', { class: 'muted repeat-preview', 'aria-live': 'polite' });
  const schedule = h('div', { class: 'form-subgroup' }, frequency, interval, end, preview);
  const mode = frequency.querySelector('select');
  const date = start.querySelector('input');
  const days = interval.querySelector('input');
  const until = end.querySelector('input');
  const repeatEvery = () => mode.value === 'monthly' ? 'monthly' : Number(mode.value === 'custom' ? days.value : mode.value);
  function updatePreview() {
    interval.hidden = days.disabled = mode.value !== 'custom';
    end.hidden = until.disabled = preview.hidden = !mode.value;
    start.querySelector('span').textContent = mode.value ? 'Первая дата' : 'Дата';
    until.min = date.value;
    preview.textContent = '';
    if (!mode.value || !isDate(date.value) || !days.validity.valid || !until.validity.valid) return;
    const row = { date: date.value, repeat: { every: repeatEvery(), until: until.value } };
    const dates = [0, 1, 2].map(index => reminderDate(row, index)).filter(Boolean);
    preview.append(h('span', {}, (dates.length === 1 ? 'Одна дата' : 'Первые даты') +
      (until.value ? '' : ' · без даты окончания')), ...dates.map(key => h('time', { datetime: key }, displayDate(key))));
  }
  for (const field of [date, mode, days, until]) {
    field.addEventListener('input', updatePreview);
    field.addEventListener('change', updatePreview);
  }
  updatePreview();
  const task = control('title', 'Что нужно сделать', item?.title, { required: true, placeholder: 'Например, заменить воду' });
  const examples = h('div', { class: 'wide task-examples' }, ['Кормление', 'Замена воды', 'Уборка террариума'].map(title =>
    button(title, () => { task.querySelector('input').value = title; })));
  const pet = control('petId', 'Паук', item?.petId ?? (inCare ? filters.pet : ''), { choices: choicesForPets(true) });
  task.classList.add('wide');
  pet.classList.add('wide');
  const inputs = [
    task, ...(!item ? [examples] : []), pet, start,
    control('time', 'Время оповещения', item?.time, { type: 'time' }),
    schedule,
    control('note', 'Комментарий', item?.note, { type: 'textarea' })
  ];
  if (item?.repeat) inputs.push(h('small', { class: 'wide' },
    'Изменения затронут всю серию. Выполненные даты вне нового расписания сохранятся отдельно.'));
  if (item) inputs.push(button(item.repeat ? 'Остановить серию' : 'Удалить напоминание', () => {
    showForm(item.repeat ? 'Остановить серию?' : 'Удалить напоминание?', [
      h('p', { class: 'wide' }, '«' + item.title + '»' + (item.repeat
        ? '. Все невыполненные повторы исчезнут. Выполненные даты останутся в календаре.' : ''))
    ], async () => {
      await commit(current => changeReminder(current.reminders, item, reschedule(item, null, uid)));
      return item.repeat ? 'Серия остановлена.' : 'Напоминание удалено.';
    }, item.repeat ? 'Остановить' : 'Удалить');
  }, 'quiet error wide'));
  showForm(item?.repeat ? 'Изменить серию' : item ? 'Изменить напоминание' : 'Новое напоминание', inputs, async input => {
    const title = String(input.get('title')).trim();
    if (!title) throw new Error('Введите название напоминания.');
    const next = { id: item?.id || uid(), petId: input.get('petId'), title,
      date: day(input.get('date'), true), time: clock(input.get('time')), note: String(input.get('note')).trim(), done: false };
    if (mode.value) next.repeat = { every: repeatEvery(), until: day(input.get('until')), completed: [] };
    await commit(current => {
      if (next.petId && !current.pets.some(pet => pet.id === next.petId)) throw new Error('Карточка паука недоступна.');
      if (!item) current.reminders.push(next);
      else changeReminder(current.reminders, item, reschedule(item, next, uid));
    });
    if (inCare && (!item || item.date !== next.date)) {
      filters.month = new Date(next.date + 'T12:00:00');
      if (filters.day) filters.day = next.date;
    }
    if (inCare && filters.pet && filters.pet !== next.petId) setCarePet(next.petId);
    return next.time && !notifications.connected()
      ? 'Сохранено. Для оповещений подключите уведомления в настройках.'
      : 'Напоминание сохранено.';
  });
}

const actions = {
  addEvent, editEvent, editReminder, addReminder: () => editReminder(),
  addPet: () => editPet(makeAPI()),
  measure: () => measurement(data, makeAPI()),
  async toggleReminder(item) {
    try {
      await commit(current => toggleReminder(current.reminders, item));
      render();
      notice((item.done ? 'Возвращено в план · ' : 'Выполнено · ') + displayDate(item.date));
    } catch (error) { notice(errorMessage(error)); }
  },
  filterPet(pet) {
    setCarePet(pet);
    render();
    screen.querySelector('select').focus();
  },
  filterDay(day) {
    filters.day = day;
    setCarePet(filters.pet);
    if (day) filters.month = new Date(day + 'T12:00:00');
    render();
    (screen.querySelector('.day[aria-pressed="true"]') || screen.querySelector('.calendar-head button'))?.focus();
  },
  changeMonth(offset) {
    filters.month = new Date(filters.month.getFullYear(), filters.month.getMonth() + offset, 1, 12);
    filters.day = '';
    setCarePet(filters.pet);
    render();
    screen.querySelectorAll('.calendar-head button')[offset === -1 ? 0 : 1].focus();
  }
};

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !saveForm) return;
  busy = true;
  $('form-error').hidden = true;
  $('submit').disabled = true;
  $('cancel').disabled = true;
  $('close-dialog').disabled = true;
  try {
    const message = await saveForm(new FormData(form));
    dialog.close();
    render();
    notice(message);
  } catch (error) {
    $('form-error').textContent = errorMessage(error);
    $('form-error').hidden = false;
  } finally {
    busy = false;
    $('submit').disabled = false;
    $('cancel').disabled = false;
    $('close-dialog').disabled = false;
  }
});
$('cancel').addEventListener('click', () => dialog.close());
$('close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
dialog.addEventListener('close', () => {
  screen.querySelector('h1')?.focus({ preventScroll: true });
  if (pendingRoute) {
    openReminder(pendingRoute);
    pendingRoute = undefined;
  }
});
if (window.visualViewport) {
  const fitDialog = () => document.documentElement.style.setProperty('--dialog-height', Math.floor(window.visualViewport.height * .9) + 'px');
  window.visualViewport.addEventListener('resize', fitDialog);
  fitDialog();
}

function download(content, name) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const anchor = h('a', { href: url, download: name, hidden: true });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function settingsView() {
  const install = h('section', { class: 'panel' }, h('h2', {}, 'Приложение на устройстве'),
    pwa.standalone() ? muted('SpiderKeeper открыт как установленное приложение.')
      : h('ul', { class: 'install-steps' },
        h('li', {}, 'iPhone · Safari → Поделиться → На экран «Домой». Включите «Открыть как веб-приложение», если есть такой переключатель.'),
        h('li', {}, 'Android и Windows · найдите установку приложения в меню совместимого браузера.')),
    h('div', { class: 'actions' }, pwa.canInstall() && button('Установить', pwa.install, 'primary'),
      button('Проверить обновления', pwa.checkUpdates)));
  const backup = h('section', { class: 'panel' }, h('h2', {}, 'Резервная копия'),
    muted('Коллекция и фото хранятся на устройстве. Импорт добавляет записи и сохраняет обе версии при конфликте.'),
    h('div', { class: 'actions' },
      button('Экспортировать', async () => {
        try {
          const snapshot = journal ? await journal.snapshot() : { data, photos: new Map() };
          const stored = [...snapshot.photos.values()].reduce((sum, blob) => sum + blob.size, 0);
          if (stored > 24 * 1024 * 1024 && !window.confirm('Фотографии занимают около ' +
              Math.ceil(stored / 1048576) + ' МБ. JSON будет крупнее. Продолжить экспорт?')) return;
          const text = await createBackup(snapshot, record);
          download(text, 'SpiderKeeper-' + localStamp().slice(0, 10) + '.json');
          notice('Резервная копия подготовлена.');
        } catch (error) { notice(errorMessage(error)); }
      }, 'primary'),
      button('Импортировать', () => showForm('Импорт резервной копии', [
        control('backup', 'Файл SpiderKeeper в формате JSON', '', { type: 'file', required: true, accept: '.json,application/json' })
      ], async values => {
        const file = values.get('backup');
        if (file.size > 32 * 1024 * 1024 && !window.confirm('Размер копии около ' + Math.ceil(file.size / 1048576) +
            ' МБ. На iPhone импорт может упереться в доступную память. Продолжить?')) return 'Импорт отменён.';
        const backup = parseBackup(await file.text());
        await acceptWrite(await storeBackup(journal, backup));
        try { saveRecord(record); }
        catch { /* The imported record was already committed to IndexedDB. */ }
        return 'Резервная копия импортирована.';
      }, 'Импортировать')),
      !journal && button('Скачать исходные данные v1', () => {
        try {
          const raw = localStorage.getItem(LEGACY_KEY);
          if (raw === null) return notice('Исходные данные v1 отсутствуют.');
          download(raw, 'SpiderKeeper-v1-recovery.json');
        } catch (error) { notice(errorMessage(error)); }
      })));
  const motion = h('input', { type: 'checkbox', checked: data.settings.motion, disabled: !journal });
  motion.addEventListener('change', async () => {
    try {
      motion.disabled = true;
      const enabled = motion.checked;
      await commit(current => { current.settings.motion = enabled; });
      render();
      screen.querySelector('input[type="checkbox"]')?.focus();
    } catch (error) {
      motion.checked = data.settings.motion;
      motion.disabled = false;
      notice(errorMessage(error));
    }
  });
  return [
    heading('Настройки', 'SpiderKeeper 0.4'),
    h('div', { class: 'two-up' }, notifications.view(data.reminders), backup),
    h('div', { class: 'two-up' }, install, h('section', { class: 'panel' }, h('h2', {}, 'Внешний вид'),
      h('label', { class: 'check' }, motion, 'Анимации и эффекты игры')))
  ];
}

async function start() {
  try {
    journal = await openJournal();
    await refresh();
  } catch (error) {
    journal = undefined;
    try { data = readLegacy(); }
    catch { /* Leave the legacy data intact for recovery. */ }
    storageError.textContent = 'Не удалось открыть хранилище для записи. ' + errorMessage(error);
    storageError.hidden = false;
  }
  $('nav').replaceChildren(...Object.entries(sections).map(([id, [label, symbol]]) =>
    h('a', { href: '#' + id }, icon(symbol), h('span', {}, label))));
  navigate();
  window.addEventListener('hashchange', navigate);
  let minute = localStamp();
  setInterval(() => {
    if (busy || dialog.open || localStamp() === minute) return;
    minute = localStamp();
    if (route === 'home' || routeParts(route).area === 'care') render();
  }, 15000);
  window.addEventListener('focus', async () => {
    if (!journal || busy || dialog.open || route === 'game') return;
    try {
      await refresh();
      render();
    } catch (error) { notice(errorMessage(error)); }
  });
}
start();
