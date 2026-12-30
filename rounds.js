import { dailyPlan, daysBetween, feedingPlan, petStatus, postStock, same, scheduleMeal, toggleReminder } from './model.js';
import { ru } from './strings.js';

export const startMolt = 'Линька началась';
const byDate = (a, b) => (b.date + b.time).localeCompare(a.date + a.time);

export function observations(data, pet, today) {
  const { latest, plan } = petStatus(data, pet, today);
  const history = data.events.filter(row => row.petId === pet.id && row.date <= today);
  const hints = [];
  if (latest?.type === ru.refusal) {
    const attempts = history.filter(row => [ru.refusal, ru.feeding, ru.molt].includes(row.type));
    if (pet.lastFeeding && pet.lastFeeding <= today) attempts.unshift({ type: ru.feeding, date: pet.lastFeeding, time: '' });
    if (pet.lastMolt && pet.lastMolt <= today) attempts.unshift({ type: ru.molt, date: pet.lastMolt, time: '' });
    let count = 0;
    for (const row of attempts.reverse().sort(byDate)) {
      if (row.type !== ru.refusal) break;
      count++;
    }
    hints.push({ title: count > 1 ? 'Отказов подряд · ' + count : 'Отказ от корма',
      detail: 'Проверьте воду и загляните в памятку об отказе от еды.', topic: 'signs', date: latest.date });
  }
  if ([ru.premolt, startMolt].includes(latest?.type)) {
    hints.push({ title: latest.type === startMolt ? 'Идёт линька' : ru.premolt,
      detail: plan && !plan.paused ? 'В плане кормления можно включить паузу.' : 'Откройте памятку о линьке.',
      topic: 'molt', date: latest.date });
  }
  if (plan?.paused && !hints.some(item => item.topic === 'molt')) {
    hints.push({ title: latest?.type === ru.molt ? 'После линьки кормление на паузе' : 'Кормление на паузе',
      detail: 'План возобновится при записи кормления с напоминанием.', topic: latest?.type === ru.molt ? 'molt' : 'food' });
  }
  const dates = [...new Set([...history.filter(row => row.type === ru.molt).map(row => row.date), pet.lastMolt]
    .filter(date => date && date <= today))].sort().slice(-3);
  if (dates.length === 3 && ![ru.premolt, startMolt].includes(latest?.type)) {
    const before = daysBetween(dates[0], dates[1]);
    const now = daysBetween(dates[1], dates[2]);
    if (now > before) hints.push({ title: 'Интервал между линьками вырос',
      detail: 'Два последних интервала в днях · ' + before + ' → ' + now, topic: 'molt', trend: true });
  }
  return hints;
}

// One feeding day can include several pets. Ignore cancelled and unrelated stock changes.
export function remainingFeedDays(data, id, count, today) {
  const cancelled = new Set(data.stock.map(row => row.undoOf).filter(Boolean));
  const totals = new Map();
  for (const row of data.stock) {
    if (row.feedId === id && row.kind === 'feeding' && row.delta < 0 && !cancelled.has(row.id) && row.date <= today) {
      totals.set(row.date, (totals.get(row.date) || 0) - row.delta);
    }
  }
  if (totals.size < 3) return null;
  const used = [...totals.keys()].sort().slice(-3).reduce((sum, date) => sum + totals.get(date), 0);
  return Math.floor(count * 3 / used);
}

export function roundState(data, now) {
  const date = now.slice(0, 10);
  const active = data.pets.filter(pet => !pet.archived);
  const plan = dailyPlan(data.reminders, now);
  const tasks = [...plan.overdue, ...plan.today];
  const saved = data.round?.date === date ? data.round : null;
  const steps = saved?.steps || [];
  const completed = new Set(steps.map(step => step.petId));
  const byId = new Map(active.map(pet => [pet.id, pet]));
  const due = new Set(tasks.map(item => item.reminder.petId));
  const order = saved?.order || active.slice().sort((a, b) =>
    Number(due.has(b.id)) - Number(due.has(a.id)) || a.name.localeCompare(b.name, 'ru', { numeric: true })).map(pet => pet.id);
  const remaining = order.filter(id => byId.has(id) && !completed.has(id));
  const pet = byId.get(remaining[0]);
  return { date, order, steps, total: steps.length + remaining.length, pet,
    tasks: pet ? tasks.filter(item => item.reminder.petId === pet.id) : [] };
}

export function saveStep(current, snapshot, state, pick, now, uid) {
  const { pet, date, steps, order } = state;
  const time = now.slice(11);
  const petId = pet.id;
  if (date !== now.slice(0, 10)) throw new Error('Начался новый день. Откройте обход заново.');
  if (!same(current.round, snapshot.round) || !current.pets.some(p => p.id === petId && !p.archived)) {
    throw new Error('Обход или коллекция изменились. Обновите страницу.');
  }
  const types = [pick.food, pick.water && 'Вода', pick.premolt && ru.premolt].filter(Boolean);
  if (pick.food && ![ru.feeding, ru.refusal].includes(pick.food)) throw new Error('Проверьте результат кормления.');
  const feed = pick.feedId && current.feeds.find(row => row.id === pick.feedId);
  if (pick.food && pick.feedId && (!feed || !same(feed, snapshot.feeds.find(row => row.id === pick.feedId)))) {
    throw new Error('Позиция корма изменилась. Обновите страницу.');
  }
  const description = feed ? [feed.name, feed.size].filter(Boolean).join(' · ') : (pick.detail || '').trim();
  if (pick.food === ru.feeding && !description) throw new Error('Выберите корм или введите название.');
  if (pick.debit && (!feed || pick.food !== ru.feeding || !Number.isSafeInteger(pick.count) || pick.count < 1)) {
    throw new Error('Проверьте корм и количество для списания.');
  }
  const selected = state.tasks.filter(item => !item.reminder.feedingDays && pick.checked?.includes(item));
  for (const { reminder } of selected) {
    if (!same(reminder, current.reminders.find(row => row.id === reminder.id))) {
      throw new Error('Задачи изменились. Обновите страницу.');
    }
  }
  for (const item of selected) {
    // Resolve the latest row again when two occurrences of the same series are due.
    const reminder = current.reminders.find(row => row.id === item.reminder.id);
    toggleReminder(current.reminders, { ...item, reminder });
  }
  for (const type of types) {
    const row = { id: uid(), petId, date, time, type, note: '', detail: type === pick.food ? description : '' };
    if (type === ru.premolt) row.sign = '';
    current.events.push(row);
    if (type !== ru.feeding) continue;
    const plan = feedingPlan(current, petId);
    if (!same(plan, feedingPlan(snapshot, petId))) throw new Error('План изменился. Обновите страницу.');
    if (plan) scheduleMeal(current, row, plan.feedingDays, plan.time, uid);
    if (pick.debit) postStock(current, { id: uid(), feedId: feed.id, kind: 'feeding', date, time, eventId: row.id,
      undoOf: '', note: description, delta: -pick.count });
  }
  current.round = { date, order, steps: [...steps, { petId, types, tasks: selected.length, units: pick.debit ? pick.count : 0 }] };
}
