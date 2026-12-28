import { species } from './catalog.js';
import { labels, ru } from './strings.js';
import { dailyPlan, reminderOccurrence, scheduled, stockCounts } from './model.js';

const paths = {
  water: 'M12 2C10 6 5 10 5 15a7 7 0 0 0 14 0c0-5-5-9-7-13zM8 15a4 4 0 0 0 4 4',
  gauge: 'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0zM12 9v9m6-12h3m-3 4h2',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  spider: 'M10 10a2 2 0 0 1 4 0v1a4 4 0 1 1-4 0zM9 10 5 7 4 4m5 9-5-2-2-3m7 7-5 1-2 2m8 0-4 2-1 2m10-12 4-3 1-3m-5 9 5-2 2-3m-7 7 5 1 2 2m-8 0 4 2 1 2',
  journal: 'M6 3h12a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm-2 14h16M8 7h8m-8 4h6',
  game: 'M7 7h10c2 0 3 2 4 5l1 4a2 2 0 0 1-3 2l-4-3H9l-4 3a2 2 0 0 1-3-2l1-4c1-3 2-5 4-5zm1 2v5m-2.5-2.5h5m5 0h.01m3 1h.01',
  settings: 'M11 3h2l.8 2.4 2 .8 2.3-1.1 1.4 1.4-1.1 2.3.8 2 2.4.8v2l-2.4.8-.8 2 1.1 2.3-1.4 1.4-2.3-1.1-2 .8L13 22h-2l-.8-2.4-2-.8-2.3 1.1-1.4-1.4 1.1-2.3-.8-2L2.5 13v-2l2.4-.8.8-2-1.1-2.3L6 4.5l2.3 1.1 2-.8zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  plus: 'M12 5v14M5 12h14', arrow: 'M4 12h15m-6-6 6 6-6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v6m8-6v6',
  feed: 'M7 11h10m-9 5 4 3 4-3m-4-13v5m-3-2 3 3 3-3',
  molt: 'M3 19C9 19 9 10 18 5M6 17C2 4 15 3 21 3c0 10-1 18-12 16M11 13V9m0 4h5',
  bell: 'M5 17h14l-2-3V9a5 5 0 1 0-10 0v5zm5 3a2 2 0 0 0 4 0',
  left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6',
  external: 'M13 4h7v7m0-7-9 9m7 0v7H4V6h7'
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'click') node.addEventListener('click', value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export const button = (label, click, kind = 'secondary', symbol) =>
  h('button', { type: 'button', class: kind, click: () => click() }, symbol && icon(symbol), label);
export const link = (label, route, kind = 'secondary', symbol) =>
  h('a', { href: '#' + route, class: 'button ' + kind }, symbol && icon(symbol), label);
export const muted = text => h('p', { class: 'muted' }, text);
export const empty = text => h('p', { class: 'empty' }, text);

export const sections = {
  home: ['Главная', 'home'], pets: ['Мои пауки', 'spider'], care: ['Уход', 'journal'],
  game: ['Игра', 'game'], settings: ['Настройки', 'settings']
};
export const eventTypes = [
  'Кормление', 'Отказ от корма', 'Линька', 'Подготовка к линьке', 'Вода',
  'Уборка террариума', 'Температура', 'Влажность', 'Заметка'
];
export const eventLabel = type => type === 'Вода' ? 'Замена воды' : type === 'Заметка' ? 'Наблюдение' : type;
export const sexLabels = labels.sex;
const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium' });
const monthFormat = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' });
const timestampFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });
export function localStamp(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function displayDate(value) {
  if (!value) return '—';
  const date = new Date(value + 'T12:00:00');
  return Number.isNaN(+date) || localStamp(date).slice(0, 10) !== value ? value : dateFormat.format(date).replace(/\sг\.$/u, '');
}
export function displayStamp(at) {
  const date = new Date(at);
  return Number.isNaN(+date) ? at : timestampFormat.format(date);
}
const dated = item => [displayDate(item.date), item.time].filter(Boolean).join(' · ');
const order = item => item.date + 'T' + item.time;
export const recent = events => [...events].sort((a, b) => order(b).localeCompare(order(a)));
export function lastEvent(data, pet, type) {
  const date = type === 'Линька' ? pet.lastMolt : pet.lastFeeding;
  return recent([
    ...data.events.filter(item => item.petId === pet.id && item.type === type),
    ...(date ? [{ petId: pet.id, type, date, time: '', detail: '', note: '' }] : [])
  ])[0];
}

export function heading(title, description, actions) {
  return h('div', { class: 'page-head' },
    h('div', {}, h('h1', { tabindex: '-1' }, title), description && muted(description)), actions);
}

const nameOf = (data, id) => data.pets.find(pet => pet.id === id)?.name || 'Паук';
export function eventList(items, data, edit) {
  return items.length ? h('ul', { class: 'items' }, items.map(item =>
    h('li', {},
      h('span', { class: 'item-icon' }, icon(item.type === 'Линька' ? 'molt' : item.type === 'Кормление' ? 'feed' : 'journal')),
      h('div', { class: 'item-content' },
        h('strong', {}, eventLabel(item.type)),
        h('small', {}, dated(item) + ' · ' + nameOf(data, item.petId)),
        item.detail && h('p', {}, item.detail), item.sign && h('p', {}, item.sign), item.note && h('p', {}, item.note)
      ),
      edit && button('Изменить', () => edit(item))
    ))) : empty('Записей пока нет.');
}
function repeatLabel(rule) {
  const label = { 1: 'Ежедневно', 7: 'Еженедельно', 14: 'Раз в две недели', monthly: 'Ежемесячно' }[rule.every];
  return (label || 'Интервал в днях · ' + rule.every) + (rule.until ? ' · по ' + displayDate(rule.until) : '');
}
function reminderList(items, data, actions, compact = false) {
  return items.length ? h('ul', { class: 'items reminders' }, items.map(item => {
    const row = item.reminder;
    const overdue = !item.done && order(item) < (item.time ? localStamp() : localStamp().slice(0, 10));
    return h('li', { class: item.done ? 'done' : undefined },
      h('span', { class: 'item-icon' }, icon('bell')),
      h('div', { class: 'item-content' }, h('strong', {}, row.title),
        h('small', {}, dated(item), row.petId && ' · ' + nameOf(data, row.petId),
          overdue && h('span', { class: 'overdue' }, ' · Просрочено')),
        !compact && row.repeat && h('small', { class: 'frequency' }, repeatLabel(row.repeat)),
        !compact && row.note && h('p', {}, row.note)),
      actions && h('div', { class: 'reminder-actions' },
        !compact && button(row.repeat ? 'Изменить серию' : 'Изменить', () => actions.editReminder(row), 'secondary'),
        button(item.done ? 'Вернуть' : 'Готово', () => actions.toggleReminder(item), item.done ? 'secondary' : 'primary')
      )
    );
  })) : empty('Напоминаний пока нет.');
}
const agenda = (rows, day) => rows.map(row => reminderOccurrence(row, day)).filter(Boolean)
  .sort((a, b) => Number(a.done) - Number(b.done) || order(a).localeCompare(order(b)));

export function panel(title, body, action) {
  return h('section', { class: 'panel' },
    h('div', { class: 'section-head' }, h('h2', {}, title), action), body);
}

let planTab;
function planPanel(data, actions, plan) {
  const tabs = { overdue: 'Просрочено', today: 'Сегодня', next: 'Дальше' };
  const labels = { overdue: 'Нет просроченных задач.', today: 'На сегодня задач больше нет.', next: 'На будущее пока ничего не запланировано.' };
  const list = h('div', { class: 'plan-list' });
  const switcher = h('div', { class: 'plan-tabs', role: 'group', 'aria-label': 'Срок задачи' });
  function show(key) {
    for (const tab of switcher.children) tab.setAttribute('aria-pressed', String(tab.dataset.period === key));
    const items = plan[key];
    list.replaceChildren(items.length ? reminderList(items, data, actions, true) : muted(labels[key]));
  }
  for (const [key, title] of Object.entries(tabs)) {
    switcher.append(h('button', { type: 'button', 'data-period': key,
      click: () => { planTab = key; show(key); } }, h('strong', {}, plan[key].length), title));
  }
  show(planTab || (plan.overdue.length ? 'overdue' : plan.today.length || !plan.next.length ? 'today' : 'next'));
  return h('section', { class: 'panel plan' },
    h('div', { class: 'section-head' }, h('h2', {}, 'План ухода'), button('Напомнить', actions.addReminder, 'quiet', 'plus')),
    switcher, list,
    h('div', { class: 'plan-foot' }, h('small', {}, 'Выполнено сегодня · ' + plan.completed),
      link('Календарь', 'care', 'quiet', 'calendar')));
}

export function homeView(data, actions, terrariumSummary, alerts) {
  const plan = dailyPlan(data.reminders, localStamp());
  const active = data.pets.filter(pet => !pet.archived);
  const counts = stockCounts(data);
  const feeds = data.feeds.filter(feed => !counts.get(feed.id));
  const now = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', weekday: 'long' }).format(new Date());
  const shortcuts = h('section', { class: 'panel shortcuts' },
    h('h2', {}, 'Быстрая запись'),
    h('div', { class: 'shortcut-grid' },
      button(ru.feeding, () => actions.addEvent(undefined, ru.feeding), 'primary', 'feed'),
      button('Замена воды', () => actions.addEvent(undefined, 'Вода'), 'secondary', 'water'),
      button(ru.molt, () => actions.addEvent(undefined, ru.molt), 'secondary', 'molt'),
      button('Измерение', actions.measure, 'secondary', 'gauge')),
    h('div', { class: 'section-head' }, link(ru.analytics, 'analytics', 'quiet', 'arrow'),
      button('Другая запись', actions.addEvent, 'quiet', 'plus')));
  const tile = (route, name, value, symbol) => h('a', { href: '#' + route }, icon(symbol), h('span', {}, name), h('strong', {}, value));
  return [
    h('section', { class: 'hero' },
      h('canvas', { class: 'hero-art', width: '740', height: '420', 'aria-hidden': 'true' }),
      h('div', { class: 'hero-copy' }, h('h1', { tabindex: '-1' }, 'Сегодня'), h('p', {}, now))),
    !active.length && h('section', { class: 'panel section-head' }, h('h2', {}, 'Моя коллекция'),
      button('Добавить паука', actions.addPet, 'primary', 'plus')),
    h('div', { class: 'dashboard' }, h('div', { class: 'stack' }, planPanel(data, actions, plan),
      (alerts.length || feeds.length) ? h('section', { class: 'panel warnings' }, h('h2', {}, 'Проверьте'),
        alerts, feeds.map(feed => link('Корм закончился · ' + feed.name, 'feeds/' + encodeURIComponent(feed.id), 'warning-link', 'arrow'))) : null),
      h('div', { class: 'stack' }, shortcuts,
        h('div', { class: 'panel summary-links' },
          tile('pets', 'Питомцы', active.length, 'spider'),
          tile('terraria', 'Террариумы', data.terraria.length, 'home'),
          tile('feeds', ru.feeds, data.feeds.length, 'feed')))),
    h('div', { class: 'two-up' },
      panel('Последние события', eventList(recent(data.events).slice(0, 4), data), link('Весь дневник', 'care', 'quiet', 'arrow')),
      panel(ru.terraria, terrariumSummary, link('Все', 'terraria', 'quiet', 'arrow'))),
    h('details', { class: 'panel home-molts' }, h('summary', {}, 'Последние линьки питомцев'),
      eventList(recent(data.pets.map(pet => lastEvent(data, pet, ru.molt)).filter(Boolean)).slice(0, 5), data))
  ].filter(Boolean);
}

const sourceLink = item => h('a', { href: item.source, target: '_blank', rel: 'noopener noreferrer' },
  'World Spider Catalog', icon('external'));

export function catalogView() {
  return panel('Справочник видов', h('div', { class: 'species-grid' }, species.map(item =>
    h('details', { class: 'species-card' },
      h('summary', {}, h('strong', {}, item.name), h('i', {}, item.scientific)),
      h('p', { class: 'muted' }, 'Ареал · ' + item.range),
      h('p', {}, item.description), h('p', {}, sourceLink(item))))));
}

export function calendarView(date, day, events, reminders, onMonth, onDay) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const first = new Date(year, month, 1, 12);
  const start = (first.getDay() + 6) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const today = localStamp().slice(0, 10);
  const records = new Set(events.map(item => item.date));
  const markers = { pending: 'План', complete: 'Готово', recorded: 'Запись' };
  const dot = key => h('i', { class: 'day-dot ' + key, 'aria-hidden': 'true' });
  const rules = reminders.map(row => ({ row, completed: new Set(row.repeat?.completed) }));
  const labels = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(label => h('span', { class: 'weekday' }, label));
  const blanks = Array.from({ length: start }, () => h('span', { 'aria-hidden': 'true' }));
  const days = Array.from({ length }, (_, index) => {
    const dayKey = localStamp(new Date(year, month, index + 1, 12)).slice(0, 10);
    const marks = new Set();
    for (const { row, completed } of rules) {
      if (scheduled(row, dayKey)) marks.add(row.done || completed.has(dayKey) ? 'complete' : 'pending');
    }
    if (records.has(dayKey)) marks.add('recorded');
    const keys = Object.keys(markers).filter(key => marks.has(key));
    return h('button', {
      type: 'button', class: 'day', 'data-date': dayKey,
      'aria-label': [displayDate(dayKey), ...keys.map(key => markers[key])].join(', '),
      'aria-current': dayKey === today ? 'date' : undefined, 'aria-pressed': String(dayKey === day),
      click: () => onDay(dayKey)
    }, String(index + 1), h('span', { class: 'day-dots' }, keys.map(dot)));
  });
  return h('section', { class: 'panel calendar' },
    h('div', { class: 'section-head' }, h('h2', {}, 'Календарь ухода'), button('Сегодня', () => onDay(today), 'quiet')),
    h('div', { class: 'calendar-head' },
      h('button', { type: 'button', class: 'quiet', 'aria-label': 'Предыдущий месяц', click: () => onMonth(-1) }, icon('left')),
      h('strong', {}, monthFormat.format(first)),
      h('button', { type: 'button', class: 'quiet', 'aria-label': 'Следующий месяц', click: () => onMonth(1) }, icon('right'))),
    h('div', { class: 'calendar-grid' }, labels, blanks, days),
    h('div', { class: 'calendar-key' }, Object.entries(markers).map(([key, label]) => h('span', {}, dot(key), label))),
    day && button('Показать все дни', () => onDay(''), 'quiet'));
}

export function careView(data, actions, filters) {
  const select = h('select', { 'aria-label': 'Питомец' },
    h('option', { value: '' }, 'Все пауки'),
    data.pets.map(pet => h('option', { value: pet.id, selected: pet.id === filters.pet }, pet.name)));
  select.addEventListener('change', () => actions.filterPet(select.value));
  const belongs = item => !filters.pet || item.petId === filters.pet;
  const datedFilter = item => !filters.day || item.date === filters.day;
  const events = recent(data.events.filter(belongs));
  const reminders = data.reminders.filter(belongs);
  const visible = agenda(reminders, filters.day);
  return [
    heading('Уход', null,
      h('div', { class: 'actions' },
        button('Напоминание', actions.addReminder, 'secondary', 'bell'),
        button('Запись', () => actions.addEvent(filters.pet, undefined, filters.day), 'primary', 'plus'))),
    h('div', { class: 'care-grid' },
      h('div', { class: 'stack' }, select,
        calendarView(filters.month, filters.day, events, reminders, actions.changeMonth, actions.filterDay)),
      h('div', { class: 'stack' },
        panel(filters.day ? 'Задачи на ' + displayDate(filters.day) : 'Напоминания', [
          !filters.day && reminders.some(row => row.repeat) && muted('По одной дате на серию. Остальные — в календаре.'),
          reminderList(visible, data, actions)
        ], link('Уведомления', 'settings', 'quiet', 'bell')),
        panel(filters.day ? 'Записи за ' + displayDate(filters.day) : 'История ухода', eventList(events.filter(datedFilter), data, actions.editEvent)))
    )
  ];
}
