export const lists = ['terraria', 'placements', 'album', 'growth', 'environment', 'maintenance', 'feeds', 'stock'];
export const homeBlocks = {
  tasks: 'Задачи и наблюдения', walk: 'Начать обход', food: 'Запас корма', climate: 'Параметры террариумов',
  shortcuts: 'Быстрая запись', links: 'Ссылки на разделы', recent: 'Последние события', molts: 'Последние линьки'
};
export const petDefaults = {
  origin: '', age: '', maturity: '', sizeCm: null, metric: 'legs', confidence: 'unknown',
  behavior: '', archived: false
};
export const terrariumDefaults = {
  name: '', kind: '', length: null, width: null, height: null, substrate: '', depth: null,
  hide: '', water: '', ventilation: '', equipment: '', location: '', started: '', note: '',
  photoId: '', thumbId: '', tempMin: null, tempMax: null, humidityMin: null, humidityMax: null
};
export const same = (left, right) => JSON.stringify(left, sortedKeys) === JSON.stringify(right, sortedKeys);
function sortedKeys(_, value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
}

export function migrate(data) {
  if (data.schema === 3) return data;
  for (const key of lists) data[key] ??= [];
  data.pets = data.pets.map(pet => ({ ...petDefaults, ...pet }));
  for (const pet of data.pets) {
    if (pet.photoId && !data.album.some(photo => photo.petId === pet.id && photo.originalId === pet.photoId)) {
      data.album.push({
        id: 'legacy-photo:' + pet.id, petId: pet.id, originalId: pet.photoId,
        thumbId: '', date: '', caption: '', optimized: false
      });
    }
  }
  data.schema = 3;
  return data;
}

export const placed = (data, petId) => {
  let latest;
  for (const item of data.placements) {
    if (item.petId === petId && (!latest || item.at >= latest.at)) latest = item;
  }
  return latest?.toId || '';
};
export function occupancy(data) {
  const latest = new Map();
  for (const item of data.placements) {
    if (!latest.has(item.petId) || item.at >= latest.get(item.petId).at) latest.set(item.petId, item);
  }
  const occupied = new Map();
  for (const pet of data.pets) {
    const id = latest.get(pet.id)?.toId;
    if (pet.archived || !id) continue;
    if (occupied.has(id)) throw new Error('В одном террариуме оказались два активных питомца.');
    occupied.set(id, pet.id);
  }
  return occupied;
}

export function movePet(data, movement) {
  if (data.placements.some(row => row.id === movement.id)) return;
  const pet = data.pets.find(item => item.id === movement.petId);
  if (!pet || pet.archived) throw new Error('Выберите активного питомца.');
  if (movement.toId) {
    if (!data.terraria.some(item => item.id === movement.toId)) throw new Error('Террариум недоступен.');
    const resident = occupancy(data).get(movement.toId);
    if (resident && resident !== pet.id) throw new Error('Этот террариум уже занят.');
  }
  const fromId = placed(data, pet.id);
  if (fromId !== movement.toId) {
    const latestAt = Math.max(0, ...data.placements.filter(item => item.petId === pet.id).map(item => Date.parse(item.at) || 0));
    const at = new Date(Math.max(Date.parse(movement.at), latestAt + 1)).toISOString();
    data.placements.push({ ...movement, fromId, at });
  }
}

export function isDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const value = new Date(date + 'T00:00:00Z');
  return Number.isFinite(+value) && value.toISOString().slice(0, 10) === date;
}
export function daysBetween(from, to) {
  return isDate(from) && isDate(to) ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) : null;
}

// Always count from the original date. A short February must not shift March.
export function reminderDate(row, index) {
  const date = new Date(row.date + 'T00:00:00Z');
  if (row.repeat.every === 'monthly') {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + index + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  } else {
    date.setUTCDate(date.getUTCDate() + index * row.repeat.every);
  }
  if (date.getUTCFullYear() > 9999) return '';
  const key = date.toISOString().slice(0, 10);
  return row.repeat.until && key > row.repeat.until ? '' : key;
}

export function scheduled(row, date) {
  if (row.paused) return false;
  if (!row.repeat) return date === row.date;
  if (!isDate(date) || date < row.date || (row.repeat.until && date > row.repeat.until)) return false;
  if (row.repeat.every !== 'monthly') return daysBetween(row.date, date) % row.repeat.every === 0;
  const month = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  return reminderDate(row, month(date) - month(row.date)) === date;
}

export function feedingDate(date, days) {
  if (!isDate(date) || !Number.isInteger(days) || days < 1 || days > 365) return '';
  return reminderDate({ date, repeat: { every: days } }, 1);
}

export const feedingPlan = (data, id) => data.reminders.find(row => row.petId === id && row.feedingDays);

// A plan follows the last actual meal. Never infer it from the title of a manual reminder.
export function scheduleMeal(data, meal, days, time, uid) {
  const pet = data.pets.find(item => item.id === meal.petId);
  const previous = feedingPlan(data, meal.petId);
  if (meal.type !== 'Кормление' || !pet || pet.archived) return;
  if (pet.lastFeeding > meal.date || data.events.some(row => row.petId === meal.petId &&
    row.type === 'Кормление' && row.date + row.time > meal.date + meal.time)) return;
  if (previous) {
    const { feedingDays, mealId, paused, ...task } = previous;
    changeReminder(data.reminders, previous, !paused && previous.date <= meal.date ? [{ ...task, done: true }] : []);
  }
  if (!days) return;
  const date = feedingDate(meal.date, days);
  if (!date) throw new Error('Укажите интервал от 1 до 365 дней.');
  data.reminders.push({ id: uid(), petId: meal.petId, mealId: meal.id, feedingDays: days,
    title: 'Покормить', date, time: clock(time), done: false, note: '' });
}

export function reviseMeal(data, old, row) {
  const plan = data.reminders.find(item => item.mealId === old.id);
  if (!plan) return;
  if (row.type !== 'Кормление' || row.petId !== old.petId) {
    changeReminder(data.reminders, plan, []);
  } else if (old.date !== row.date || old.time !== row.time) {
    const latest = data.events.filter(item => item.petId === row.petId && item.type === 'Кормление')
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0];
    plan.mealId = latest.id;
    plan.date = feedingDate(latest.date, plan.feedingDays);
  }
}

export function petStatus(data, pet, today) {
  const types = ['Кормление', 'Отказ от корма', 'Подготовка к линьке', 'Линька началась', 'Линька'];
  const history = data.events.filter(row => row.petId === pet.id && types.includes(row.type));
  if (pet.lastFeeding) history.unshift({ type: 'Кормление', date: pet.lastFeeding, time: '' });
  if (pet.lastMolt) history.unshift({ type: 'Линька', date: pet.lastMolt, time: '' });
  const latest = history.reverse().filter(row => isDate(row.date) && row.date <= today)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0];
  const plan = feedingPlan(data, pet.id);
  return { latest, plan };
}

// With no day selected, show one outstanding occurrence per series, including overdue ones.
export function reminderOccurrence(row, day = '') {
  if (row.paused || (day && !scheduled(row, day))) return null;
  let date = day || row.date;
  let done = row.done;
  if (row.repeat) {
    const completed = new Set(row.repeat.completed);
    if (!day) {
      for (let index = 1; completed.has(date); index++) {
        const next = reminderDate(row, index);
        if (!next) break;
        date = next;
      }
    }
    done = completed.has(date);
  }
  return { reminder: row, date, time: row.time, done };
}

// Find the next date without walking through years of overdue occurrences.
export function nextAfter(row, today) {
  if (row.date > today) {
    const item = reminderOccurrence(row);
    return item.done ? null : item;
  }
  if (!row.repeat) return null;
  const month = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  let index = row.repeat.every === 'monthly' ? month(today) - month(row.date)
    : Math.floor(daysBetween(row.date, today) / row.repeat.every) + 1;
  const completed = new Set(row.repeat.completed);
  while (true) {
    const date = reminderDate(row, index++);
    if (!date) return null;
    if (date > today && !completed.has(date)) return { reminder: row, date, time: row.time, done: false };
  }
}

export function dailyPlan(rows, now) {
  const today = now.slice(0, 10);
  const plan = { overdue: [], today: [], next: [], completed: 0 };
  for (const row of rows) {
    if (row.paused) continue;
    const first = reminderOccurrence(row);
    const current = reminderOccurrence(row, today);
    if (!first.done && first.date < today) plan.overdue.push(first);
    if (current?.done) plan.completed++;
    else if (current) {
      if (row.time && row.time < now.slice(11)) {
        plan.overdue.push(current);
      } else plan.today.push(current);
    }
    const future = nextAfter(row, today);
    if (future) plan.next.push(future);
  }
  for (const list of [plan.overdue, plan.today, plan.next]) {
    list.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '24:00').localeCompare(b.time || '24:00'));
  }
  return plan;
}

export function changeReminder(rows, original, replacement) {
  const index = rows.findIndex(row => row.id === original.id);
  if (index < 0 || !same(rows[index], original)) {
    throw new Error('Напоминание изменилось в другом окне. Откройте его заново.');
  }
  rows.splice(index, 1, ...replacement);
}

export function toggleReminder(rows, { reminder, date, done }) {
  if (!scheduled(reminder, date)) throw new Error('На этот день нет напоминания.');
  const next = { ...reminder };
  if (reminder.repeat) {
    const completed = new Set(reminder.repeat.completed);
    if (done) completed.delete(date);
    else completed.add(date);
    next.repeat = { ...reminder.repeat, completed: [...completed].sort() };
  } else next.done = !done;
  changeReminder(rows, reminder, [next]);
}

// Preserve completed dates outside the edited schedule as individual reminders.
export function reschedule(original, next, uid) {
  const rows = next ? [next] : [];
  if (!original.repeat && !next?.repeat) {
    if (next) next.done = original.done;
    return rows;
  }
  const completed = original.repeat?.completed ?? (original.done && next ? [original.date] : []);
  for (const date of completed) {
    if (next && scheduled(next, date)) {
      if (next.repeat) next.repeat.completed.push(date);
      else next.done = true;
    } else {
      const { repeat, ...single } = original;
      rows.push({ ...single, id: uid(), date, done: true });
    }
  }
  return rows;
}

export function validateSchedule(row) {
  const rule = row.repeat;
  if (rule === undefined) return;
  if (!rule || row.done || !isDate(row.date) ||
      !(rule.every === 'monthly' || (Number.isInteger(rule.every) && rule.every >= 1 && rule.every <= 365)) ||
      !(rule.until === '' || (isDate(rule.until) && rule.until >= row.date)) ||
      !Array.isArray(rule.completed) || new Set(rule.completed).size !== rule.completed.length ||
      rule.completed.some(date => !scheduled(row, date))) {
    throw new Error('Проверьте даты и интервал повторяющегося напоминания.');
  }
}
export function amount(value, min = 0, max = Number.MAX_SAFE_INTEGER, whole = false) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max || (whole && !Number.isSafeInteger(parsed))) {
    throw new Error('Проверьте числовое значение.');
  }
  return parsed;
}
export function day(value, required = false) {
  const valueText = String(value ?? '');
  if ((required || valueText) && !isDate(valueText)) throw new Error('Укажите корректную дату.');
  return valueText;
}
export function clock(value) {
  if (value && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Укажите корректное время.');
  return value || '';
}

export function stockCounts(data) {
  const counts = new Map();
  for (const entry of data.stock) counts.set(entry.feedId, (counts.get(entry.feedId) ?? 0) + entry.delta);
  return counts;
}
export function postStock(data, entry) {
  if (data.stock.some(row => row.id === entry.id)) return;
  if (!data.feeds.some(item => item.id === entry.feedId)) throw new Error('Позиция корма недоступна.');
  if (!Number.isSafeInteger(entry.delta) || !entry.delta) throw new Error('Изменение запаса должно быть целым числом.');
  const result = (stockCounts(data).get(entry.feedId) ?? 0) + entry.delta;
  if (!Number.isSafeInteger(result) || result < 0) throw new Error('На складе недостаточно насекомых или превышен диапазон количества.');
  if (entry.eventId && data.stock.some(row => row.eventId === entry.eventId)) {
    throw new Error('Списание для этого кормления уже зарегистрировано.');
  }
  data.stock.push(entry);
}

export function undoStock(data, itemId, entry) {
  const original = data.stock.find(row => row.id === itemId);
  if (!original || original.undoOf || data.stock.some(row => row.undoOf === itemId)) {
    throw new Error('Эта операция уже отменена или недоступна.');
  }
  postStock(data, { ...entry, feedId: original.feedId, delta: -original.delta, kind: 'undo', eventId: '', undoOf: itemId });
}
export const photoKeys = data => new Set([
  data.settings?.coverId,
  ...data.pets.map(pet => pet.photoId),
  ...data.terraria.flatMap(item => [item.photoId, item.thumbId]),
  ...data.album.flatMap(item => [item.originalId, item.thumbId])
].filter(Boolean));

const ID = value => typeof value === 'string' && value.trim() !== '';
const string = value => typeof value === 'string';
const optionalDate = value => value === '' || isDate(value);
const optionalTime = value => value === '' || (string(value) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));
const finite = (min, max) => value => value === null || (Number.isFinite(value) && value >= min && value <= max);
const positive = finite(0, Number.MAX_SAFE_INTEGER);
const size = finite(.01, Number.MAX_SAFE_INTEGER);
const temperature = finite(-273.15, Number.MAX_SAFE_INTEGER);
const humidity = finite(0, 100);
const oneOf = (...choices) => value => choices.includes(value);
const metric = oneOf('legs', 'body');
const bool = value => typeof value === 'boolean';
const kind = oneOf('', 'ground', 'tree', 'burrow', 'universal');
const validAt = value => string(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const range = (low, high) => low === null || high === null || low <= high;
const descriptions = Object.fromEntries(['substrate','ventilation','equipment','location','note'].map(field => [field, string]));
const rules = {
  album: { petId: ID, originalId: ID, thumbId: string, date: optionalDate, caption: string, optimized: bool },
  terraria: {
    name: ID, kind, length: size, width: size, height: size, depth: positive, ...descriptions,
    hide: oneOf('', 'yes', 'no'), water: oneOf('', 'yes', 'no'), started: optionalDate, photoId: string, thumbId: string,
    tempMin: temperature, tempMax: temperature, humidityMin: humidity, humidityMax: humidity
  },
  placements: { petId: ID, fromId: string, toId: string, date: isDate, at: validAt, note: string },
  growth: { petId: ID, date: isDate, metric, size: value => value !== null && size(value), note: string },
  environment: { terrariumId: ID, date: isDate, time: optionalTime, temperature, humidity, note: string },
  maintenance: { terrariumId: ID, date: isDate, time: optionalTime, type: ID, note: string },
  feeds: { name: ID, size: string, acquired: optionalDate, price: positive, location: string, note: string,
    currency: value => value === undefined || (string(value) && /^[A-Z]{3}$/.test(value)) },
  stock: { feedId: ID, delta: value => Number.isSafeInteger(value) && value !== 0, eventId: string, undoOf: string,
    kind: oneOf('add', 'remove', 'dead', 'correct', 'feeding', 'undo'), date: isDate, time: optionalTime, note: string }
};

function checkedRows(data, key, spec) {
  const rows = data[key];
  if (!Array.isArray(rows)) throw new Error('В копии отсутствует раздел «' + key + '».');
  const ids = new Map();
  for (const row of rows) {
    if (!row || !ID(row.id) || ids.has(row.id) || Object.entries(spec).some(([field, check]) => !check(row[field]))) {
      throw new Error('Повреждённая или повторяющаяся запись в разделе «' + key + '».');
    }
    ids.set(row.id, row);
  }
  return ids;
}

const petRules = {
  name: ID, archived: bool, sizeCm: size, metric, origin: string, age: string, behavior: string,
  maturity: oneOf('', 'juvenile', 'adult'), confidence: oneOf('unknown', 'tentative', 'confirmed'),
  sex: oneOf('unknown', 'male', 'female'), scientific: string, species: string, stage: string, size: string,
  acquired: string, lastMolt: string, lastFeeding: string, notes: string, photoId: string,
  history: rows => Array.isArray(rows) && rows.every(item => item && string(item.at) &&
    Array.isArray(item.fields) && item.fields.every(string) && (item.values === undefined ||
      (Array.isArray(item.values) && item.values.every(field => field && string(field.label) &&
        string(field.before) && string(field.after)))))
};

export function validate(data, photos) {
  const pets = checkedRows(data, 'pets', petRules);
  const events = checkedRows(data, 'events', { petId: ID, type: ID, date: string, time: string, detail: string, note: string });
  checkedRows(data, 'reminders', { title: ID, date: ID, petId: string, time: string, note: string, done: bool });
  const planned = new Set();
  for (const row of data.reminders) {
    validateSchedule(row);
    if (row.paused !== undefined && (typeof row.paused !== 'boolean' || !row.feedingDays)) {
      throw new Error('Пауза доступна только для плана кормления.');
    }
    if (row.feedingDays === undefined && row.mealId === undefined) continue;
    const meal = events.get(row.mealId);
    if (!pets.has(row.petId) || pets.get(row.petId).archived || planned.has(row.petId) || row.repeat || row.done ||
        !meal || meal.petId !== row.petId || meal.type !== 'Кормление' || !isDate(row.date) ||
        feedingDate(meal.date, row.feedingDays) !== row.date) throw new Error('Проверьте план кормления питомца.');
    planned.add(row.petId);
  }
  const tables = Object.fromEntries(lists.map(key => [key, checkedRows(data, key, rules[key])]));
  const { coverId = '', feedId = '', largeText = false, hiddenHome = [] } = data.settings || {};
  if (!Array.isArray(hiddenHome) || hiddenHome.some(key => typeof key !== 'string' || !Object.hasOwn(homeBlocks, key))) {
    throw new Error('Проверьте выбранные блоки главной страницы.');
  }
  if (!string(coverId) || !string(feedId) || (feedId && !tables.feeds.has(feedId)) || !bool(largeText)) {
    throw new Error('Проверьте настройки главного экрана в копии.');
  }
  const exists = (table, key) => !key || table.has(key);
  for (const row of [...data.album, ...data.placements, ...data.growth]) {
    if (!pets.has(row.petId)) throw new Error('В копии отсутствует связанная карточка паука.');
  }
  for (const row of data.placements) {
    if (!exists(tables.terraria, row.fromId) || !exists(tables.terraria, row.toId)) {
      throw new Error('В истории переселений отсутствует террариум.');
    }
  }
  for (const row of data.terraria) {
    if (!range(row.tempMin, row.tempMax) || !range(row.humidityMin, row.humidityMax)) {
      throw new Error('Нижняя граница диапазона выше верхней.');
    }
  }
  for (const row of [...data.environment, ...data.maintenance]) {
    if (!tables.terraria.has(row.terrariumId) || (row.temperature === null && row.humidity === null)) {
      throw new Error('Некорректная запись террариума.');
    }
  }
  for (const event of data.events) {
    if (event.molt !== undefined) {
      const row = event.molt;
      if (event.type !== 'Линька' || !row || !metric(row.metric) || !size(row.before) || !size(row.after) ||
          !string(row.condition) || !Array.isArray(row.photoIds) ||
          row.photoIds.some(id => tables.album.get(id)?.petId !== event.petId)) {
        throw new Error('Некорректная запись линьки или ссылка на её фото.');
      }
    }
    if (event.sign !== undefined && !string(event.sign)) throw new Error('Некорректный признак подготовки к линьке.');
  }
  const balances = new Map();
  const seenStock = new Map();
  const undone = new Set();
  const debits = new Set();
  for (const row of data.stock) {
    if ((row.kind === 'feeding') !== Boolean(row.eventId) || (row.kind === 'undo') !== Boolean(row.undoOf) ||
        (row.kind === 'add' && row.delta < 0) || (['remove', 'dead'].includes(row.kind) && row.delta > 0)) {
      throw new Error('В копии обнаружена некорректная операция с кормом.');
    }
    if (!tables.feeds.has(row.feedId) || (row.eventId && (events.get(row.eventId)?.type !== 'Кормление' ||
        row.kind !== 'feeding' || row.delta >= 0))) throw new Error('Некорректная связь учёта кормов.');
    if (row.eventId) {
      const key = JSON.stringify([row.feedId, row.eventId]);
      if (debits.has(key)) throw new Error('Найдено повторное списание корма.');
      debits.add(key);
    }
    if (row.undoOf) {
      const source = seenStock.get(row.undoOf);
      if (!source || source.undoOf || row.kind !== 'undo' || source.feedId !== row.feedId ||
          source.delta !== -row.delta || undone.has(row.undoOf)) throw new Error('Некорректная отмена операции с кормом.');
      undone.add(row.undoOf);
    }
    const balance = (balances.get(row.feedId) ?? 0) + row.delta;
    if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('В копии обнаружен некорректный остаток корма.');
    balances.set(row.feedId, balance);
    seenStock.set(row.id, row);
  }
  occupancy(data);
  if (photos && [...photoKeys(data)].some(key => !photos.has(key))) {
    throw new Error('В копии отсутствует файл фотографии.');
  }
}

function merge(existing, incoming, project = row => row, compatible = () => true) {
  const used = new Map(existing.map(row => [row.id, row]));
  const ids = new Map();
  for (const original of incoming) {
    const row = project({ ...original });
    for (let index = 0; ; index++) {
      row.id = index ? original.id + ':import:' + index : original.id;
      const previous = used.get(row.id);
      if (previous && (!same(previous, row) || !compatible(previous, original))) continue;
      if (!previous) {
        existing.push(row);
        used.set(row.id, row);
      }
      ids.set(original.id, row.id);
      break;
    }
  }
  return ids;
}
const remap = (ids, key) => ids.get(key) ?? key;

export function mergeCollections(current, incoming, files) {
  const byPhoto = (row, keys) => {
    for (const key of keys) row[key] = remap(files, row[key]);
    return row;
  };
  const existingOwners = occupancy(current);
  const incomingOwners = occupancy(incoming);
  const pets = merge(current.pets, incoming.pets, row => byPhoto(row, ['photoId']));
  const applyPet = row => ({ ...row, petId: remap(pets, row.petId) });
  const terraria = merge(current.terraria, incoming.terraria, row => byPhoto(row, ['photoId', 'thumbId']),
    (previous, source) => {
      const assigned = incomingOwners.get(source.id);
      const occupant = existingOwners.get(previous.id);
      return !assigned || !occupant || remap(pets, assigned) === occupant;
    });
  const album = merge(current.album, incoming.album,
    row => byPhoto(applyPet(row), ['originalId', 'thumbId']));
  const events = merge(current.events, incoming.events, row => {
    if (row.molt) row.molt = { ...row.molt, photoIds: row.molt.photoIds.map(id => remap(album, id)) };
    return applyPet(row);
  });
  const plans = new Set(current.reminders.filter(row => row.feedingDays).map(row => row.petId));
  // Keep the active local interval on re-import, including when the backup is older.
  merge(current.reminders, incoming.reminders.filter(row => !row.feedingDays || !plans.has(remap(pets, row.petId))),
    row => row.feedingDays ? { ...applyPet(row), mealId: remap(events, row.mealId) } : applyPet(row));
  merge(current.growth, incoming.growth, applyPet);
  merge(current.placements, incoming.placements, row => ({
    ...applyPet(row), fromId: remap(terraria, row.fromId), toId: remap(terraria, row.toId)
  }));
  for (const key of ['environment', 'maintenance']) {
    merge(current[key], incoming[key], row => ({ ...row, terrariumId: remap(terraria, row.terrariumId) }));
  }
  const feeds = merge(current.feeds, incoming.feeds, undefined, (previous, source) => {
    const saved = current.stock.filter(row => row.feedId === previous.id);
    const received = incoming.stock.filter(row => row.feedId === source.id);
    const matched = new Map();
    let prefix = true;
    received.forEach((original, index) => {
      const expected = { ...original, feedId: previous.id, eventId: remap(events, original.eventId),
        undoOf: remap(matched, original.undoOf) };
      const found = saved.find(row => (row.id === original.id || row.id.startsWith(original.id + ':lot:' + previous.id)) &&
        same(row, { ...expected, id: row.id }));
      if (found) matched.set(original.id, found.id);
      if (index < saved.length && (!found || saved[index].id !== found.id)) prefix = false;
    });
    if (prefix && received.length >= saved.length) return true;
    if (matched.size === received.length) return true;
    return false;
  });
  const settings = { ...incoming.settings };
  if (settings.coverId) settings.coverId = remap(files, settings.coverId);
  if (settings.feedId) settings.feedId = remap(feeds, settings.feedId);
  const usedStock = new Map(current.stock.map(row => [row.id, row]));
  const stockIds = new Map();
  for (const original of incoming.stock) {
    const feedId = remap(feeds, original.feedId);
    const standard = usedStock.get(original.id);
    const row = { ...original, feedId, eventId: remap(events, original.eventId), undoOf: remap(stockIds, original.undoOf) };
    if ((standard && !same(standard, row)) || feedId !== original.feedId) row.id += ':lot:' + feedId;
    for (let index = 1; usedStock.has(row.id) && !same(usedStock.get(row.id), row); index++) {
      row.id = original.id + ':lot:' + feedId + ':' + index;
    }
    stockIds.set(original.id, row.id);
    if (!usedStock.has(row.id)) {
      usedStock.set(row.id, row);
      current.stock.push(row);
    }
  }
  return settings;
}
