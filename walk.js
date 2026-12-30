import { button, displayDate, h, heading, icon, link, localStamp, muted, recent } from './ui.js';
import { feedingPlan, placed, same, stockCounts } from './model.js';
import { observations, roundState, saveStep } from './rounds.js';
import { stockLabel } from './feed.js';
import { ru } from './strings.js';

const labels = { [ru.feeding]: 'Поел', [ru.refusal]: 'Отказался', 'Вода': 'Вода заменена', [ru.premolt]: 'Признаки линьки' };

function finish(data, steps, update) {
  const count = test => steps.filter(test).length;
  const skipped = count(step => !step.types.length && !step.tasks);
  const stat = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
  const finished = button('Завершить обход', async () => {
    try {
      await update(current => {
        if (!same(current.round, data.round)) throw new Error('Обход изменился. Обновите страницу.');
        delete current.round;
      });
      location.hash = 'home';
    } catch (error) { message.textContent = error.message; }
  }, 'primary', 'check');
  const message = h('p', { role: 'alert' });
  return h('section', { class: 'walk' }, heading('Итоги обхода', 'С записями · ' + (steps.length - skipped) + ' из ' + steps.length),
    h('div', { class: 'panel' }, h('dl', { class: 'walk-stats' },
      Object.entries(labels).map(([type, label]) => stat(label, count(step => step.types.includes(type)))),
      stat('Задачи выполнены', steps.reduce((n, step) => n + step.tasks, 0)),
      stat('Списано корма, шт.', steps.reduce((n, step) => n + step.units, 0)), stat('Пропущено', skipped))),
    finished, message, link('Открыть дневник', 'care', 'quiet', 'journal'));
}

export function roundView(data, api, update) {
  const state = roundState(data, localStamp());
  const { date, pet, steps, total, tasks } = state;
  const back = link('На главную', 'home', 'quiet', 'left');
  if (!pet) return steps.length ? finish(data, steps, update) :
    h('section', { class: 'walk' }, back, heading('Обход', 'Нет активных питомцев.'), link('К коллекции', 'pets'));
  const plan = feedingPlan(data, pet.id);
  const terra = data.terraria.find(item => item.id === placed(data, pet.id));
  const hints = observations(data, pet, date);
  const history = recent(data.events.filter(row => row.petId === pet.id && row.date <= date).reverse());
  const last = history.find(row => row.type === ru.feeding);
  const water = history.find(row => row.type === 'Вода');
  const when = day => day === date ? 'сегодня' : displayDate(day);
  const mealDate = [last?.date, pet.lastFeeding].filter(d => d && d <= date).sort().at(-1);
  const thumb = data.album.find(photo => photo.petId === pet.id && photo.originalId === pet.photoId);
  const chosen = new Set();
  const inputs = new Map();
  const checks = tasks.filter(task => !task.reminder.feedingDays).map(item => {
    const input = h('input', { type: 'checkbox' });
    input.onchange = refresh;
    return { item, input };
  });
  const control = (key, title, value, options) => api.control(key, title, value, options);
  const counts = stockCounts(data);
  const preferred = data.settings.feedId || '';
  const pick = control('feed', 'Корм из запаса', preferred, { choices: [['', 'Другой корм'],
    ...data.feeds.map(feed => [feed.id, stockLabel(feed, counts)])] });
  const select = pick.querySelector('select');
  pick.hidden = !data.feeds.length;
  const detail = control('detail', 'Название корма', '', { placeholder: 'Введите название' });
  const debit = h('input', { type: 'checkbox' });
  const debitLabel = h('label', { class: 'check' }, debit, 'Списать из запаса');
  const quantity = control('count', 'Списать, шт.', 1, { type: 'number', min: 1, step: 1, inputmode: 'numeric' });
  const feeding = h('div', { class: 'walk-feeding panel' }, pick, detail, debitLabel, quantity,
    plan && muted('После записи интервал начнётся заново · ' + plan.feedingDays + ' дн.'));
  const error = h('p', { role: 'alert', class: 'walk-error' });
  const next = button('', advance, 'primary walk-next');
  const selectedTasks = () => checks.filter(row => row.input.checked).map(row => row.item);
  function refresh() {
    const ate = chosen.has(ru.feeding);
    feeding.hidden = !ate;
    detail.hidden = Boolean(select.value);
    debitLabel.hidden = !select.value;
    quantity.hidden = !debit.checked;
    for (const [type, input] of inputs) input.setAttribute('aria-pressed', String(chosen.has(type)));
    const saving = chosen.size || selectedTasks().length;
    const final = steps.length + 1 === total;
    next.replaceChildren(saving ? (final ? 'Сохранить и подвести итог' : 'Сохранить и дальше') :
      (final ? 'Пропустить и подвести итог' : 'Пропустить'), icon('arrow'));
    next.classList.toggle('primary', Boolean(saving));
    next.classList.toggle('secondary', !saving);
    error.textContent = '';
  }
  function toggle(type) {
    if (chosen.has(type)) chosen.delete(type);
    else {
      if (type === ru.feeding) chosen.delete(ru.refusal);
      if (type === ru.refusal) chosen.delete(ru.feeding);
      chosen.add(type);
    }
    if (!chosen.has(ru.feeding)) debit.checked = false;
    refresh();
  }
  select.onchange = () => { debit.checked = false; refresh(); };
  debit.onchange = refresh;
  async function advance() {
    if (next.disabled || !next.isConnected) return;
    next.disabled = true;
    const food = [ru.feeding, ru.refusal].find(type => chosen.has(type));
    const pick = { food, water: chosen.has('Вода'), premolt: chosen.has(ru.premolt), checked: selectedTasks(),
      feedId: food === ru.feeding ? select.value : '', detail: food === ru.feeding ? detail.querySelector('input').value : '',
      debit: debit.checked, count: quantity.querySelector('input').valueAsNumber };
    try {
      await update(current => saveStep(current, data, state, pick, localStamp(), api.uid));
    } catch (e) {
      next.disabled = false;
      error.textContent = e.name === 'QuotaExceededError' ? 'Не хватает места на устройстве.' : e.message;
    }
  }
  for (const [type, symbol] of [[ru.feeding, 'feed'], [ru.refusal, 'minus'], ['Вода', 'water'], [ru.premolt, 'molt']]) {
    const action = button(labels[type], () => toggle(type), 'secondary', symbol);
    action.dataset.type = type;
    inputs.set(type, action);
  }
  refresh();
  const index = steps.length + 1;
  return h('section', { class: 'walk' },
    h('div', { class: 'section-head' }, back, h('strong', {}, 'Обход · ' + index + ' из ' + total)),
    h('progress', { max: total, value: index, 'aria-label': 'Питомец в обходе' }),
    h('div', { class: 'walk-pet panel' },
      h('div', { class: 'walk-photo' }, pet.photoId ? api.picture(thumb?.thumbId || pet.photoId, pet.name, true) : icon('spider')),
      h('div', {}, h('h1', {}, pet.name), terra && h('small', {}, terra.name),
        mealDate && h('p', {}, 'Поел · ' + when(mealDate)), water && h('p', {}, 'Вода · ' + when(water.date)),
        !mealDate && !water && pet.scientific && h('i', {}, pet.scientific))),
    plan && !plan.paused && h('div', { class: 'walk-plan' }, icon('bell'), 'План кормления · ' + when(plan.date)),
    hints.length > 0 && h('p', { class: 'walk-note' }, hints[0].title, hints[0].date && ' · ' + when(hints[0].date)),
    checks.length > 0 && h('div', { class: 'walk-tasks' }, h('h2', {}, 'Задачи календаря'),
      checks.map(({ input, item }) => h('label', { class: 'check' }, input,
        [item.reminder.title, when(item.date), item.time].filter(Boolean).join(' · ')))),
    h('h2', {}, 'Что отметим?'), h('div', { class: 'walk-options' }, [...inputs.values()]),
    feeding, error, next,
    h('small', {}, 'Можно выбрать несколько действий. После перехода записи сохранятся в дневнике.'),
    link('Паспорт питомца', 'pets/' + encodeURIComponent(pet.id), 'quiet', 'spider'));
}
