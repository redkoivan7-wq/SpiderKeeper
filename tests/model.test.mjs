import assert from 'node:assert/strict';
import test from 'node:test';
import { changeReminder, dailyPlan, daysBetween, mergeCollections, migrate, movePet, occupancy, postStock, reminderDate,
  reminderOccurrence, reschedule, scheduled, stockCounts, terrariumDefaults, toggleReminder, undoStock, validate } from '../model.js';
import { createBackup, normalize, parseBackup } from '../storage.js';
import { feedingDate, feedingPlan, petStatus, reviseMeal, scheduleMeal } from '../model.js';
import { scheduleFor } from '../push.js';
import { applyChange, initialActivity, petJournal } from '../recovery.js';
import { relativeDay } from '../routine.js';
import { observations, remainingFeedDays, roundState, saveStep } from '../rounds.js';
import { species, speciesOf, searchSpecies } from '../catalog.js';

test('Guide search accepts aliases but passport identification needs a full match', () => {
  assert.equal(new Set(species.map(row => row.id)).size, 24);
  for (const row of species) {
    assert.equal(speciesOf({ scientific: row.scientific.toUpperCase() }), row);
    assert.equal(speciesOf({ species: row.name }), row);
    for (const url of [row.guide, row.source, row.photo.page]) assert.equal(new URL(url).protocol, 'https:');
  }
  assert.equal(speciesOf({ scientific: 'Tliltocatl', species: species[0].name }), undefined);
  assert.equal(searchSpecies('brachypelma albopilosum')[0], species[0]);
  assert.equal(searchSpecies('черный бразильский')[0].scientific, 'Grammostola pulchra');
});

test('A paused plan skips calendar and push, then restarts without misleading history', () => {
  const data = baseline();
  data.events.push(event);
  scheduleMeal(data, event, 3, '16:00', () => 'plan1');
  const plan = data.reminders[0];
  plan.paused = 'true';
  assert.throws(() => validate(data));
  plan.paused = true;
  validate(data);
  assert.deepEqual(scheduleFor(data.reminders), []);
  assert.deepEqual(dailyPlan(data.reminders, '2026-11-25T18:00'), { overdue: [], today: [], next: [], completed: 0 });
  const meal = { ...event, id: 'later', date: '2026-12-01' };
  data.events.push(meal);
  scheduleMeal(data, meal, 3, '16:00', () => 'plan2');
  validate(data);
  assert.equal(data.reminders.length, 1);
  assert.deepEqual(scheduleFor(data.reminders), [{ date: '2026-12-04', time: '16:00' }]);
});

const date = '2026-11-21';
const at = date + 'T08:00:00.000Z';
const baseline = () => migrate(normalize({
  pets: [{ id: 1, name: 'Паук', species: 'Описание из старого дневника' }],
  events: [{ petId: 1, type: 'Линька', date, note: 'Старая линька' }]
}));
const feed = { id: 'lot', name: 'Сверчки', size: '', acquired: '', price: null, currency: 'RUB', location: '', note: '' };
const event = { id: 'feeding', petId: '1', type: 'Кормление', date, time: '08:00', detail: 'Сверчки', note: '' };
const movement = { id: 'm1', petId: '1', fromId: '', toId: 't1', date, at, note: '' };
const terrarium = { ...terrariumDefaults, id: 't1', name: 'Первый террариум' };
const entry = { id: 'init', feedId: 'lot', kind: 'add', delta: 9, date, time: '', note: '', eventId: '', undoOf: '' };
const spend = { ...entry, id: 'spend', kind: 'feeding', delta: -3, eventId: 'feeding' };

test('Undo restores an entire meal, reminder and inventory, and rejects stale revisions', () => {
  const d = baseline();
  d.feeds.push(feed);
  d.stock.push(entry);
  const before = structuredClone(d);
  const saved = applyChange(d, {}, current => {
    current.events.push(event);
    scheduleMeal(current, event, 4, '14:30', () => 'plan');
    postStock(current, spend);
  }, initialActivity());
  validate(d);
  assert.match(saved.undo.title, /Списано 3/);
  assert.throws(() => applyChange(d, {}, null, { revision: 2 }, saved.undo), /изменились/);
  assert.deepEqual(applyChange(d, {}, null, { revision: 1 }, saved.undo).data, before);
});

test('Individual backup leaves out other pets, shared stock, settings, cover and game record', async () => {
  const d = baseline();
  d.settings.coverId = 'private';
  d.pets.push({ ...d.pets[0], id: 'other', name: 'Питомец другого владельца', photoId: 'private' });
  d.events.push(event, { ...event, id: 'otherEvent', petId: 'other' });
  d.feeds.push(feed);
  d.stock.push(entry, spend);
  d.gameRecord = 777;
  scheduleMeal(d, event, 3, '09:00', () => 'meal');
  const data = petJournal(d, '1');
  const copy = parseBackup(await createBackup({ data, photos: new Map() }, 0));
  assert.equal(copy.data.pets.length, 1);
  assert.equal(copy.data.reminders[0].mealId, event.id);
  assert(copy.data.events.every(row => row.petId === '1'));
  assert.equal(copy.data.stock.length, 0);
  assert.deepEqual(copy.data.settings, {});
  assert.equal(copy.record, 0);
  assert.throws(() => petJournal(d, 'missing'));
});

test('Relative days use the local date and home preferences survive backup', async () => {
  assert.equal(relativeDay('2026-11-20', date), 'вчера');
  assert.equal(relativeDay('2026-11-24', date), 'через 3 дня');
  assert.equal(relativeDay('2026-10-31', date), '21 день назад');
  assert.equal(relativeDay('', date), '—');
  const data = baseline();
  data.settings.hiddenHome = ['food', 'recent'];
  const copy = parseBackup(await createBackup({ data, photos: new Map() }, 0));
  assert.deepEqual(copy.data.settings.hiddenHome, data.settings.hiddenHome);
  data.settings.hiddenHome = ['invalid'];
  assert.throws(() => validate(data));
});

test('Observations count consecutive refusals and compare unique past molt dates', () => {
  const d = baseline();
  const pet = d.pets[0];
  const add = (type, date) => d.events.push({ ...event, type, date });
  add('Линька', '2026-11-18');
  add('Линька', '2026-11-16');
  add('Линька', '2026-11-18');
  add('Отказ от корма', date);
  add('Вода', date);
  add('Отказ от корма', date);
  add('Отказ от корма', date);
  add('Кормление', '2026-11-23');
  const hints = observations(d, pet, date);
  assert.match(hints[0].title, /подряд · 3/);
  assert.match(hints[1].detail, /2 → 3/);
  add('Кормление', date);
  assert.equal(observations(d, pet, date).length, 1);
  add('Линька началась', date);
  assert.equal(observations(d, pet, date)[0].topic, 'molt');
});

test('Supply estimate groups pets by feeding day and ignores undone or unrelated stock', () => {
  const stock = [entry, ...['16','17','18','18','19'].map((day, i) => ({ ...spend, id: 'f' + i, date: '2026-11-' + day })),
    { ...entry, undoOf: 'f4' }, { ...spend, feedId: 'other' }];
  assert.equal(remainingFeedDays({ stock }, feed.id, 8, date), 2);
  assert.equal(remainingFeedDays({ stock }, feed.id, 8, '2026-11-17'), null);
});

test('Round prioritizes due pets, saves plans and stock once, excludes archived and resets next day', async () => {
  const d = baseline();
  d.pets.push({ ...d.pets[0], id: '2', name: 'А' }, { ...d.pets[0], id: '3', archived: true });
  d.events.push(event);
  d.feeds.push(feed);
  d.stock.push(entry);
  let i = 0;
  const uid = () => 'round-' + i++;
  scheduleMeal(d, event, 2, '11:00', uid);
  d.reminders.push({ id: 'task', title: 'Вода', petId: '1', date, time: '', note: '', done: false,
    repeat: { every: 1, until: '', completed: [] } });
  const now = '2026-11-23T12:00';
  const state = roundState(d, now);
  assert.equal(state.pet.id, '1');
  assert.equal(state.total, 2);
  const snapshot = structuredClone(d);
  const pick = { food: 'Кормление', feedId: feed.id, debit: true, count: 2, water: true, checked: state.tasks };
  saveStep(d, snapshot, state, pick, now, uid);
  validate(d);
  assert.deepEqual(d.events.slice(-2).map(row => row.type), ['Кормление', 'Вода']);
  assert.equal(stockCounts(d).get(feed.id), 7);
  assert.deepEqual(d.reminders.find(r => r.id === 'task').repeat.completed, [date, '2026-11-23']);
  assert.equal(feedingPlan(d, '1').date, '2026-11-25');
  assert.throws(() => saveStep(d, snapshot, state, pick, now, uid), /изменились/);
  assert.equal(roundState(d, now).pet.id, '2');
  assert.equal(roundState(d, '2026-11-24T11:00').steps.length, 0);
  const copy = parseBackup(await createBackup({ data: d, photos: new Map() }, 0)).data;
  assert.equal(copy.round, undefined);
  assert.equal(copy.events.length, d.events.length);
});

test('meal interval follows actual date and leaves manual reminders alone', () => {
  const d = baseline();
  const manual = { id: 'manual', title: 'Покормить', petId: '1', date, time: '', note: '', done: false };
  d.reminders.push(manual);
  let i = 0;
  const uid = () => 'auto-' + (++i);
  function record(id, date, days) {
    const meal = { ...event, id, date };
    d.events.push(meal);
    scheduleMeal(d, meal, days, '16:30', uid);
    validate(d);
    return meal;
  }
  assert.equal(feedingDate('2028-02-28', 2), '2028-03-01');
  assert.equal(feedingDate(date, 0), '');
  assert.equal(feedingDate(date, 1.5), '');
  assert.equal(feedingDate(date, 366), '');
  record('one', date, 3);
  assert.deepEqual(scheduleFor(d.reminders), [{date: '2026-11-24', time: '16:30'}]);
  record('early', '2026-11-22', 5);
  record('older', '2026-11-20', 4);
  assert.equal(d.reminders.length, 2);
  assert.equal(feedingPlan(d, '1').date, '2026-11-27');
  const last = record('late', '2026-11-29', 3);
  assert.equal(d.reminders.filter(item => item.done).length, 1);
  assert.equal(feedingPlan(d, '1').date, '2026-12-02');
  const edited = { ...last, date: '2026-11-30' };
  d.events[d.events.length - 1] = edited;
  reviseMeal(d, last, edited);
  assert.equal(feedingPlan(d, '1').date, '2026-12-03');
  record('turn-off', '2026-12-01', null);
  assert.equal(feedingPlan(d, '1'), undefined);
  assert.deepEqual(d.reminders[0], manual);
});

test('meal plans survive v3 restore and remapping and reject bad references', async () => {
  const d = baseline();
  d.events.push(event);
  scheduleMeal(d, event, 7, '16:00', () => 'planned');
  d.reminders[0].paused = true;
  const copy = parseBackup(await createBackup({ data: d, photos: new Map() }, 0)).data;
  const local = baseline();
  local.pets[0].name = 'Другой';
  local.events.push({ ...event, detail: 'Отличие' });
  for (let i = 0; i < 2; i++) mergeCollections(local, copy, new Map());
  validate(local);
  assert.equal(local.reminders.length, 1);
  const plan = feedingPlan(local, local.pets[1].id);
  assert.notEqual(plan.mealId, event.id);
  assert.equal(plan.paused, true);
  assert.deepEqual(scheduleFor(local.reminders), []);
  plan.mealId = event.id;
  assert.throws(() => validate(local), /план кормления/);
});

test('status follows dated observations, not water, notes or future entries', () => {
  const d = baseline();
  const current = () => petStatus(d, d.pets[0], date).latest.type;
  for (const type of ['Подготовка к линьке', 'Линька началась', 'Линька', 'Отказ от корма', 'Кормление']) {
    d.events.push({ ...event, type }, { ...event, type: 'Вода' }, { ...event, type: 'Отказ от корма', date: '2027-01-01' });
    assert.equal(current(), type);
  }
});

test('v2 copy and persisted schema migrate without inventing fields', () => {
  const box = {
    format: 'spiderkeeper', version: 2, record: 30,
    pets: [{ id: 'p', name: 'Исходный паук', species: 'Не определён', photoId: 'old-photo' }],
    events: [{ id: 'e', petId: 'p', type: 'Линька', date, note: 'Исходная запись' }],
    reminders: [], photos: [['old-photo', 'data:image/png;base64,iVBORw0KGgo=']]
  };
  const migrated = parseBackup(JSON.stringify(box));
  assert.equal(migrated.data.schema, 3);
  assert.equal(migrated.record, 30);
  assert.equal(migrated.data.pets[0].species, 'Не определён');
  assert.equal(migrated.data.pets[0].confidence, 'unknown');
  assert.equal(migrated.data.album[0].originalId, 'old-photo');
  assert.equal(migrated.data.album[0].date, '');
  assert.equal(migrated.data.events[0].note, 'Исходная запись');
  assert.equal(migrated.data.events[0].time, '');
  assert.equal(migrate(migrated.data), migrated.data);
  const old = { ...migrated.data, schema: undefined, album: undefined, customSettings: { kept: true } };
  assert.equal(migrate(old).customSettings.kept, true);
});

test('one current occupant and retained movement history', () => {
  const data = baseline();
  data.pets.push({ ...data.pets[0], id: '2' });
  data.terraria.push(terrarium, { ...terrarium, id: 't2' });
  movePet(data, movement);
  assert.throws(() => movePet(data, { ...movement, id: 'm2', petId: '2' }), /уже занят/);
  movePet(data, { ...movement, id: 'm3', toId: 't2' });
  assert.equal(data.placements[1].fromId, 't1');
  assert.equal(occupancy(data).get('t2'), '1');
  assert(!occupancy(data).has('t1'));
  validate(data);
});

test('ledger is idempotent and can undo a debit once', () => {
  const data = baseline();
  data.events.push(event);
  data.feeds.push(feed);
  postStock(data, entry);
  postStock(data, spend);
  postStock(data, spend);
  assert.equal(stockCounts(data).get(feed.id), 6);
  assert.throws(() => postStock(data, { ...spend, id: 'again' }), /уже зарегистрировано/);
  assert.throws(() => postStock(data, { ...entry, kind: 'dead', id: 'dead', delta: -7 }), /недостаточно/);
  undoStock(data, spend.id, { ...entry, id: 'undo' });
  assert.equal(stockCounts(data).get(feed.id), 9);
  assert.throws(() => undoStock(data, spend.id, { ...entry, id: 'again' }), /уже отменена/);
  validate(data);
});

test('merge conflicts preserve album–molt, placement, measurement and food references', () => {
  const make = (name, value, debit) => {
    const data = baseline();
    data.pets[0].name = name;
    data.pets[0].photoId = 'image';
    data.terraria.push(structuredClone(terrarium));
    data.placements.push(structuredClone(movement));
    data.environment.push({ id: 'env', terrariumId: 't1', date, time: '08:00', temperature: value, humidity: null, note: '' });
    data.album.push({ id: 'album', petId: '1', originalId: 'image', thumbId: '', date, caption: name, optimized: false });
    data.events[0].molt = { metric: 'legs', before: 3, after: 4, condition: name, photoIds: ['album'] };
    data.events.push({ ...event, note: name });
    data.feeds.push(structuredClone(feed));
    data.stock.push(structuredClone(entry), { ...spend, delta: debit });
    validate(data);
    return data;
  };
  const local = make('Первый', 22, -3);
  const copy = make('Другой', 25, -5);
  mergeCollections(local, copy, new Map([['image', 'image2']]));
  validate(local);
  assert.equal(local.pets.length, 2);
  assert.equal(local.terraria.length, 2);
  assert.equal(local.feeds.length, 2);
  assert.equal(local.environment[1].terrariumId, local.terraria[1].id);
  assert.equal(occupancy(local).get(local.terraria[1].id), local.pets[1].id);
  assert.equal(local.events.find(item => item.petId === local.pets[1].id && item.molt).molt.photoIds[0], local.album[1].id);
  assert.equal(local.stock.at(-1).eventId, local.events.at(-1).id);
  assert.equal(stockCounts(local).get(local.feeds[1].id), 4);
  const before = structuredClone(local);
  mergeCollections(local, copy, new Map([['image', 'image2']]));
  assert.deepEqual(local, before);
});

test('date differences and malformed v3 references', () => {
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('2026-02-31', date), null);
  const data = baseline();
  data.album.push({ id: 'photo', petId: 'missing', originalId: 'file', thumbId: '', date: '', caption: '', optimized: false });
  assert.throws(() => parseBackup(JSON.stringify({ format: 'spiderkeeper', version: 3, ...data, photos: [] })), /связанная карточка/);
  assert.throws(() => parseBackup('{'), SyntaxError);
});

const series = (every, until = '') => ({
  id: 'r', date: '2024-01-31', time: '09:30', petId: '1', title: 'Вода', note: '', done: false,
  repeat: { every, until, completed: [] }
});

test('calendar repeats use the original day, leap years and inclusive ends', () => {
  const row = series('monthly', '2024-04-30');
  assert.deepEqual([0, 1, 2, 3, 4].map(i => reminderDate(row, i)),
    ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '']);
  assert(scheduled(row, '2024-02-29'));
  assert(!scheduled(row, '2024-03-29'));
  assert(!scheduled(row, '2024-05-31'));
  assert.equal(reminderDate(series('monthly'), 13), '2025-02-28');
  for (const interval of [1, 3, 7, 14, 365]) {
    const daily = series(interval);
    const date = reminderDate(daily, 50);
    assert.equal(daysBetween(daily.date, date), 50 * interval);
    assert(scheduled(daily, date));
    assert(!scheduled(daily, '2024-01-30'));
  }
});

test('one mark per occurrence, undo, finite schedules and stale actions', () => {
  const rows = [series(7, '2024-02-07')];
  const first = reminderOccurrence(rows[0]);
  assert.equal(reminderOccurrence(rows[0], '2024-02-01'), null);
  toggleReminder(rows, reminderOccurrence(rows[0], '2024-02-07'));
  assert.equal(reminderOccurrence(rows[0]).date, first.date);
  assert.throws(() => toggleReminder(rows, first), /другом окне/);
  toggleReminder(rows, reminderOccurrence(rows[0]));
  assert.equal(reminderOccurrence(rows[0]).done, true);
  toggleReminder(rows, reminderOccurrence(rows[0], first.date));
  assert.deepEqual(rows[0].repeat.completed, ['2024-02-07']);
  assert.equal(reminderOccurrence(rows[0]).done, false);
  assert.equal(rows.length, 1);
});

test('daily overview separates late, all-day and future tasks and skips completed dates', () => {
  const monthly = series('monthly');
  monthly.repeat.completed = ['2024-01-31', '2024-03-31'];
  const daily = series(1);
  daily.time = '';
  const plan = dailyPlan([monthly, daily], '2024-02-29T09:30');
  assert.deepEqual(plan.overdue.map(row => row.date), ['2024-01-31']);
  assert.deepEqual(plan.today.map(row => row.time), ['09:30', '']);
  assert.deepEqual(plan.next.map(row => row.date), ['2024-03-01', '2024-04-30']);
  assert.equal(dailyPlan([monthly], '2024-02-29T09:31').overdue.length, 1);
  monthly.repeat.completed.push('2024-02-29');
  assert.equal(dailyPlan([monthly], '2024-02-29T09:31').completed, 1);
  assert.equal(dailyPlan([series(7, '2024-02-07')], '2025-01-01T10:00').next.length, 0);
});

test('editing or stopping preserves completed dates and leaves one-off behavior intact', () => {
  const row = series(1);
  row.repeat.completed = [row.date, '2024-02-01'];
  const edited = reschedule(row, series(7), () => 'saved');
  assert.deepEqual(edited[0].repeat.completed, [row.date]);
  assert.equal(reminderOccurrence(edited[0]).date, '2024-02-07');
  assert.equal(edited[1].date, '2024-02-01');
  assert.equal(edited[1].done, true);
  assert(!edited[1].repeat);
  const single = edited[1];
  changeReminder(edited, edited[0], reschedule(edited[0], null, () => 'finished'));
  assert(edited.every(row => row.done && !row.repeat));
  assert.deepEqual(reschedule(single, null), []);
  assert.equal(reschedule(single, { ...single, date: '2024-03-15', done: false })[0].done, true);
});

test('series in v3 survive export, duplicate imports and pet conflicts', async () => {
  const data = baseline();
  data.reminders = [series(14)];
  toggleReminder(data.reminders, reminderOccurrence(data.reminders[0]));
  const backup = parseBackup(await createBackup({ data, photos: new Map() }, 0));
  const current = baseline();
  current.pets[0].name = 'Другой паук';
  mergeCollections(current, backup.data, new Map());
  mergeCollections(current, backup.data, new Map());
  assert.equal(current.reminders.length, 1);
  assert.equal(current.reminders[0].petId, current.pets[1].id);
  assert.equal(reminderOccurrence(current.reminders[0]).date, '2024-02-14');
  validate(current);
});

test('invalid or ambiguous schedules are rejected before import', () => {
  for (const patch of [{ every: 0 }, { every: -1 }, { every: 1.5 }, { every: 366 }, { every: '7' },
    { until: '2024-01-30' }, { until: '2024-02-31' }, { completed: ['2024-02-01'] },
    { completed: ['2024-01-31', '2024-01-31'] }, { completed: null }]) {
    const row = series(7);
    Object.assign(row.repeat, patch);
    assert.throws(() => parseBackup(JSON.stringify({ format: 'spiderkeeper', version: 3,
      ...baseline(), reminders: [row], photos: [] })), /интервал/);
  }
});

test('cover and selected feed follow photo and lot remapping and reject broken backup references', () => {
  const local = baseline();
  const incoming = baseline();
  local.feeds.push(feed);
  incoming.feeds.push({ ...feed, name: 'Тараканы' });
  incoming.settings = { ...incoming.settings, feedId: feed.id, coverId: 'original', largeText: true };
  const photos = new Map([['original', 'photo-hash']]);
  const settings = mergeCollections(local, incoming, photos);
  assert.equal(settings.feedId, local.feeds[1].id);
  assert.equal(settings.coverId, 'photo-hash');
  assert.equal(settings.largeText, true);
  assert.deepEqual(mergeCollections(local, incoming, photos), settings);
  local.settings = settings;
  validate(local, new Map([['photo-hash', true]]));
  assert.throws(() => validate(local, new Map()), /фотографии/);
  local.settings.feedId = 'missing';
  assert.throws(() => validate(local), /настройки/);
  local.settings.feedId = '';
  local.settings.largeText = 'no';
  assert.throws(() => validate(local), /настройки/);
});
