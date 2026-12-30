import { backupThreshold } from './recovery.js';
import { roundView } from './walk.js';
import { guideLink, guideView } from './guide.js';
import { LEGACY_KEY, createBackup, openJournal, parseBackup, readLegacy, storeBackup, uid } from './storage.js';
import { button, careView, displayDate, displayStamp, empty, h, heading, icon, link, localStamp, muted, sections } from './ui.js';
import { homeView, alertCards, attention, configureHome } from './dashboard.js';
import { chooseCover, chooseFeed } from './appearance.js';
import { mountGame } from './game.js';
import { setupPwa } from './pwa.js';
import { setupNotifications } from './push.js';
import { changeReminder, clock, day, isDate, migrate, reminderDate, reschedule, toggleReminder } from './model.js';
import { mediaScope } from './media.js';
import { collectionView, comparisonView, editPet, passportView, pathFor } from './collection.js';
import { analyticsView, environmentPanel, growthPanel, terrariumStats } from './analytics.js';
import { eventEditor } from './care.js';
import { editPlan } from './routine.js';
import { feedView } from './feed.js';
import { assign, measurement, terrariaView, terrariumView } from './terraria.js';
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
try { if (localStorage.getItem('spiderkeeper_view') === 'rows') collectionFilters.mode = 'rows'; } catch { /* Use cards. */ }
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
const menu = h('dialog', { class: 'menu', 'aria-labelledby': 'menu-title' });
document.body.append(menu);
function showMenu(title, entries) {
  const close = button('×', () => menu.close(), 'quiet');
  close.setAttribute('aria-label', 'Закрыть');
  menu.replaceChildren(h('div', { class: 'section-head' }, h('h2', { id: 'menu-title' }, title), close), ...entries);
  menu.showModal();
}
function addMenu() {
  const action = (title, symbol, fn) => button(title, () => { menu.close(); fn(); }, 'menu-row', symbol);
  showMenu('Добавить', [
    action('Кормление', 'feed', () => addEvent(undefined, ru.feeding)),
    action('Замена воды', 'water', () => addEvent(undefined, 'Вода')),
    action('Массовый уход', 'group', bulkCare),
    action(ru.molt, 'molt', () => addEvent(undefined, ru.molt)),
    action('Замер', 'gauge', actions.measure),
    action('Другая запись', 'journal', addEvent),
    action('Напоминание', 'bell', actions.addReminder),
    action('Паука', 'spider', actions.addPet)
  ]);
}
menu.addEventListener('click', event => { if (event.target.closest('a')) menu.close(); });
$('bell').append(icon('bell'));
$('bell').addEventListener('click', () => {
  const warnings = attention(data).filter(card => card.kind !== 'available');
  showMenu('Уведомления', [
    muted($('connection').textContent),
    warnings.length ? alertCards(warnings) : muted('Нет предупреждений о запасах и замерах.'),
    link('Календарь ухода', 'care', 'menu-row', 'calendar'),
    link('Настроить уведомления', 'settings', 'menu-row', 'settings')
  ]);
});
document.querySelector('.brand').prepend(icon('spider'));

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

function notice(message, withUndo = false) {
  clearTimeout(statusTimer);
  const canUndo = withUndo && journal?.undoTitle;
  status.replaceChildren(h('span', {}, message));
  if (canUndo) status.append(button('Отменить', undoLast, 'quiet'));
  status.hidden = false;
  statusTimer = setTimeout(() => { status.hidden = true; }, canUndo ? 9000 : 3200);
}

async function undoLast() {
  if (busy || dialog.open || !journal?.undoTitle) return;
  busy = true;
  try {
    acceptWrite(await journal.undo());
    const { area, id } = routeParts(route);
    const list = { pets: data.pets, feeds: data.feeds, terraria: data.terraria }[area];
    if (id && list && !list.some(row => row.id === id)) location.hash = area;
    else render();
    notice('Действие отменено.');
  } catch (error) {
    await refresh().catch(() => {});
    render();
    notice(errorMessage(error));
  } finally { busy = false; }
}
const pwa = setupPwa({
  connection: $('connection'), update: $('update'), notice,
  canReload: () => !busy && !dialog.open && !menu.open
});
pwa.installAvailable.addEventListener('change', () => { if (route === 'settings') render(); });
const notifications = setupNotifications({
  control, showForm, notice, read: () => journal.read(),
  redraw() { if (route === 'settings' && !dialog.open && !busy) render(); }
});
let pendingRoute;
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type !== 'OPEN_REMINDER') return;
  if (menu.open) menu.close();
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

const areas = { round: 'Обход', guide: 'Помощник владельца', terraria: ru.terraria, feeds: ru.feeds, analytics: ru.analytics };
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
    control, showForm, commit, write, notice, uid, readFile, newMediaScope, exportCopy,
    backupDue: journal?.activity.changes >= backupThreshold ? journal.activity.changes : 0,
    petCreated(id) {
      const { query, sex, maturity, species, availability } = collectionFilters;
      if (route !== 'pets' || query || sex || maturity || species || availability !== 'active') {
        location.hash = pathFor('pets', id);
      }
    },
    picture: (...args) => { media ??= newMediaScope(); return media.picture(...args); },
    addEvent, editEvent, bulkCare, addPet: selected => editPet(makeAPI(), undefined, selected),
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
    : ['analytics', 'round'].includes(area) ? 'home' : ['game', 'guide'].includes(area) ? 'settings' : area;
  document.body.classList.toggle('is-home', area === 'home');
  document.documentElement.classList.toggle('large', !!data.settings.largeText);
  const cards = attention(data);
  const warnings = cards.filter(card => card.kind !== 'available').length;
  $('bell').classList.toggle('unread', warnings > 0);
  $('bell').setAttribute('aria-label', 'Уведомления. Предупреждений — ' + warnings);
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
    case 'guide': {
      const owner = page && data.pets.find(item => encodeURIComponent(item.id) === page);
      screen.append(...guideView(data, api, id, owner));
      return;
    }
    case 'game':
      gameCleanup = mountGame(screen, {
        record, saveRecord, motion: data.settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches, notice
      });
      return;
    case 'round':
      screen.append(roundView(data, api, async change => {
        if (busy) return;
        busy = true;
        try {
          await commit(change);
          render();
          if (route === 'round') {
            window.scrollTo(0, 0);
            $('content').focus({ preventScroll: true });
          }
        } finally { busy = false; }
      }));
      return;
    case 'home':
      screen.append(...homeView(data, actions, api, cards));
      return;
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
  if (menu.open) menu.close();
  actions.completedOpen = actions.nextOpen = undefined;
  route = next;
  const parts = routeParts(next);
  if (parts.area === 'care') {
    filters.pet = data.pets.some(pet => pet.id === parts.id) ? parts.id : '';
    filters.day = isDate(parts.page) ? parts.page : '';
    if (filters.day) filters.month = new Date(filters.day + 'T12:00:00');
  }
  render();
  window.scrollTo(0, 0);
  if (route === 'settings/backup') screen.querySelector('.backup-panel')?.scrollIntoView({ block: 'center' });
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
  if (journal.undoTitle) {
    notice(journal.undoTitle, true);
  }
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
    notice(message, true);
  } catch (error) { notice(errorMessage(error)); }
}
function addEvent(petId, type, date) { eventEditor(data, makeAPI(), petId, type, date); }
function bulkCare() { eventEditor(data, makeAPI(), undefined, 'Вода', undefined, undefined, true); }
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
  dialog.scrollTop = 0;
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
  if (item?.feedingDays) return editPlan(data, makeAPI(), item);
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

screen.addEventListener('toggle', event => {
  if (event.target.matches('.fold')) actions.completedOpen = event.target.open;
  if (event.target.matches('.upcoming')) actions.nextOpen = event.target.open;
}, true);
const actions = {
  cover: () => { if (journal) chooseCover(data, makeAPI()); else notice('Хранилище недоступно.'); },
  feed: () => chooseFeed(data, makeAPI()),
  addEvent, editEvent, editReminder, addReminder: () => editReminder(),
  addPet: () => editPet(makeAPI()),
  measure: () => measurement(data, makeAPI()),
  async toggleReminder(item) {
    if (item.reminder.feedingDays) return addEvent(item.reminder.petId, ru.feeding);
    try {
      await commit(current => toggleReminder(current.reminders, item));
      render();
      if (route === 'home') {
        (screen.querySelector('.tasks .task:not(.done)') || screen.querySelector('.fold summary') ||
          screen.querySelector('.plan a'))?.focus({ preventScroll: true });
      }
      notice((item.done ? 'Возвращено в план · ' : 'Выполнено · ') + displayDate(item.date), true);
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
    const revision = journal.activity.revision;
    const message = await saveForm(new FormData(form));
    dialog.close();
    render();
    notice(message === 'Запись добавлена в дневник.' && journal.undoTitle ? journal.undoTitle : message, revision !== journal.activity.revision);
  } catch (error) {
    $('form-error').textContent = errorMessage(error);
    $('form-error').hidden = false;
    $('form-error').scrollIntoView({ block: 'center' });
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

async function exportCopy(petId) {
  try {
    const snapshot = journal ? await journal.snapshot(petId) : { data, photos: new Map() };
    if (petId && !journal) throw new Error('Для экспорта питомца откройте локальное хранилище.');
    const stored = [...snapshot.photos.values()].reduce((sum, blob) => sum + blob.size, 0);
    if (stored > 24 * 1024 * 1024 && !window.confirm('Фотографии занимают около ' +
        Math.ceil(stored / 1048576) + ' МБ. JSON будет крупнее. Продолжить экспорт?')) return;
    const text = await createBackup(snapshot, petId ? 0 : record);
    const prefix = petId ? 'SpiderKeeper-pet-' : 'SpiderKeeper-';
    download(text, prefix + localStamp().slice(0, 10) + '.json');
    if (!petId && journal) {
      await journal.markExported(snapshot);
      if (route === 'settings' && !dialog.open) render();
    }
    notice(petId ? 'Файл питомца подготовлен. Проверьте загрузки.' : 'Файл подготовлен. Проверьте, что он сохранён на устройстве.');
  } catch (error) { notice(errorMessage(error)); }
}

function settingsView() {
  const install = h('section', { class: 'panel' }, h('h2', {}, 'Приложение на устройстве'),
    pwa.standalone() ? muted('SpiderKeeper открыт как установленное приложение.')
      : h('ul', { class: 'install-steps' },
        h('li', {}, 'iPhone · Safari → Поделиться → На экран «Домой». Включите «Открыть как веб-приложение», если есть такой переключатель.'),
        h('li', {}, 'Android и Windows · найдите установку приложения в меню совместимого браузера.')),
    h('div', { class: 'actions' }, pwa.canInstall() && button('Установить', pwa.install, 'primary'),
      button('Проверить обновления', pwa.checkUpdates)));
  const activity = journal?.activity;
  const backup = h('section', { class: 'panel backup-panel' }, h('h2', {}, 'Резервная копия'),
    activity && h('div', { class: 'backup-info' },
      h('strong', {}, activity.exportedAt ? 'Полный экспорт · ' + displayStamp(activity.exportedAt) : 'Даты полного экспорта пока нет'),
      h('span', {}, 'Изменений · ' + activity.changes),
      activity.changes >= backupThreshold && h('b', {}, 'Пора обновить копию')),
    muted('Коллекция и фото хранятся на устройстве. Импорт добавляет записи и сохраняет обе версии при конфликте.'),
    h('div', { class: 'actions' },
      button('Экспортировать', () => exportCopy(), 'primary'),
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
  function toggle(key, label) {
    const input = h('input', { type: 'checkbox', id: key, checked: data.settings[key], disabled: !journal });
    input.addEventListener('change', async () => {
      try {
        input.disabled = true;
        await commit(current => { current.settings[key] = input.checked; });
        render();
        $(key)?.focus({ preventScroll: true });
      } catch (error) {
        input.checked = !!data.settings[key];
        input.disabled = false;
        notice(errorMessage(error));
      }
    });
    return h('label', { class: 'check' }, input, label);
  }
  const appearance = h('section', { class: 'panel' }, h('h2', {}, 'Внешний вид'),
    h('div', { class: 'actions' }, button('Фото в шапке', actions.cover, 'secondary', 'camera'),
      button(data.feeds.length ? 'Выбрать корм' : 'Добавить корм', actions.feed, 'secondary', 'feed')),
    button('Настроить главную', () => configureHome(data, makeAPI()), 'secondary home-config', 'settings'),
    toggle('largeText', 'Крупный текст'), toggle('motion', 'Анимации и эффекты игры'));
  return [
    heading('Настройки', 'SpiderKeeper 0.9'),
    ...(journal?.undoTitle ? [button('Отменить последнее действие · ' + journal.undoTitle, undoLast, 'secondary undo-last')] : []),
    guideLink(),
    h('div', { class: 'actions section-links' }, link(ru.feeds, 'feeds', 'secondary', 'feed'),
      link(ru.terraria, 'terraria', 'secondary', 'home'), link(ru.analytics, 'analytics', 'secondary', 'journal'),
      link('Охота паука', 'game', 'secondary', 'game')),
    h('div', { class: 'two-up' }, appearance, notifications.view(data.reminders)),
    h('div', { class: 'two-up' }, backup, install)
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
  const tab = (id, label, symbol) => h('a', { href: '#' + id }, icon(symbol), h('span', {}, label));
  $('nav').replaceChildren(tab('home', 'Главная', 'home'), tab('pets', 'Пауки', 'spider'),
    button(h('span', {}, 'Добавить'), addMenu, 'add', 'plus'),
    tab('care', 'Календарь', 'calendar'), tab('settings', 'Ещё', 'more'));
  navigate();
  window.addEventListener('hashchange', navigate);
  let minute = localStamp();
  setInterval(() => {
    if (busy || dialog.open || menu.open || localStamp() === minute) return;
    const newDay = minute.slice(0, 10) !== localStamp().slice(0, 10);
    minute = localStamp();
    if ((newDay && routeParts(route).area === 'pets') || route === 'home' || routeParts(route).area === 'care') render();
  }, 15000);
  window.addEventListener('focus', async () => {
    if (!journal || busy || dialog.open || route === 'game') return;
    try {
      await refresh();
      if (!['guide', 'round'].includes(routeParts(route).area)) render();
    } catch (error) { notice(errorMessage(error)); }
  });
}
start();
