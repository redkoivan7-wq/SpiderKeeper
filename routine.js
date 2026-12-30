import { amount, changeReminder, clock, daysBetween, feedingDate, petStatus } from './model.js';
import { button, displayDate, h, icon, localStamp, muted } from './ui.js';
import { ru } from './strings.js';

export function statusLine(data, pet, api) {
  if (pet.archived) return null;
  const today = localStamp().slice(0, 10);
  const { latest, plan } = petStatus(data, pet, today);
  const labels = {
    [ru.premolt]: 'Подготовка к линьке', 'Линька началась': 'Идёт линька',
    [ru.refusal]: 'Отказ от корма', [ru.molt]: 'Линька завершена', [ru.feeding]: 'Поел'
  };
  const when = date => ({ 0: 'сегодня', 1: 'вчера' }[daysBetween(date, today)] || displayDate(date));
  const last = latest && h('span', {
    class: [ru.feeding, ru.molt].includes(latest.type) ? 'recent-care' : 'recent-care watch'
  }, icon([ru.premolt, ru.molt, 'Линька началась'].includes(latest.type) ? 'molt' : 'feed'),
  labels[latest.type] + ' · ' + when(latest.date));
  const next = plan && button(plan.paused ? 'Кормление на паузе' : (plan.date < today ? 'Пропущено · ' : 'Покормить · ') +
    (plan.date === today ? 'сегодня' : displayDate(plan.date)) + (plan.time ? ' в ' + plan.time : ''),
    () => editPlan(data, api, plan), 'quiet plan-link' + (!plan.paused && plan.date <= today ? ' watch' : ''), 'bell');
  return last || next ? h('div', { class: 'care-status' }, last, next) : null;
}

export function intervalFields(api) {
  const days = api.control('feedingDays', 'Через сколько дней', '', {
    type: 'number', inputmode: 'numeric', min: 1, max: 365, step: 1, required: true
  });
  const time = api.control('feedingTime', 'Время оповещения', '', { type: 'time' });
  const check = h('input', { type: 'checkbox', name: 'scheduleMeal' });
  const date = h('small', { class: 'wide', 'aria-live': 'polite' });
  const inputs = h('div', { class: 'interval-fields wide' }, days, time, date);
  const section = h('div', { class: 'form-subgroup meal-plan' },
    h('label', { class: 'check wide' }, check, 'Напомнить о следующем кормлении'), inputs);
  const count = days.querySelector('input');
  const at = time.querySelector('input');
  let start, current, owner;
  function update() {
    inputs.hidden = count.disabled = at.disabled = section.hidden || !check.checked;
    const key = feedingDate(start, Number(count.value));
    date.textContent = key ? 'Следующее кормление · ' + displayDate(key) +
      (at.value ? ' в ' + at.value : ' · только в календаре') : 'Укажите интервал от 1 до 365 дней.';
  }
  section.addEventListener('input', update);
  section.addEventListener('change', update);
  return {
    section,
    configure(visible, first, plan, petId) {
      section.hidden = check.disabled = !visible;
      start = first;
      if (current !== plan || owner !== petId) {
        current = plan;
        owner = petId;
        check.checked = Boolean(plan);
        count.value = plan?.feedingDays || '';
        at.value = plan?.time ?? '18:00';
      }
      update();
    }
  };
}

export function editPlan(data, api, plan) {
  const pet = data.pets.find(item => item.id === plan.petId);
  const meal = data.events.find(item => item.id === plan.mealId);
  const fields = intervalFields(api);
  fields.configure(true, meal.date, plan);
  const pause = h('input', { type: 'checkbox', name: 'pause', checked: plan.paused });
  fields.section.querySelector('.interval-fields').append(
    h('label', { class: 'check wide' }, pause, 'Пауза до следующего кормления'),
    h('small', { class: 'wide' }, 'Календарь и уведомления этого плана возобновятся при записи кормления с напоминанием. Для обновления push нужен интернет.'));
  api.showForm('План кормления', [muted(pet.name + ' · кормление ' + displayDate(meal.date)), fields.section,
    muted('Снимите отметку, чтобы отключить напоминание.')], async input => {
    const days = amount(input.get('feedingDays'), 1, 365, true);
    await api.commit(current => changeReminder(current.reminders, plan, days ? [{
      ...plan, paused: input.has('pause'), feedingDays: days, date: feedingDate(meal.date, days), time: clock(input.get('feedingTime'))
    }] : []));
    if (!days) return 'Напоминание отключено.';
    return input.has('pause') ? 'Напоминание на паузе.' : 'План кормления обновлён.';
  });
}

export function petPicker(data) {
  const active = data.pets.filter(pet => !pet.archived).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const boxes = active.map(pet => h('input', { type: 'checkbox', name: 'batchPet', value: pet.id }));
  const count = h('strong', { 'aria-live': 'polite' });
  const all = button('Выбрать всех', () => {
    const select = boxes.some(input => !input.checked);
    for (const box of boxes) box.checked = select;
    section.dispatchEvent(new Event('change'));
  }, 'quiet');
  const section = h('div', { class: 'batch-pets wide' },
    h('div', { class: 'section-head' }, count, all),
    h('div', { class: 'pet-checks', role: 'group', 'aria-label': 'Питомцы' }, boxes.map((box, index) => {
      const pet = active[index];
      const { latest, plan } = petStatus(data, pet, localStamp().slice(0, 10));
      const note = [latest && [ru.refusal, ru.premolt, 'Линька началась'].includes(latest.type) && latest.type,
        plan && (plan.paused ? 'Кормление на паузе' : 'Кормление · ' + displayDate(plan.date))].filter(Boolean).join(' · ');
      return h('label', { class: 'check' }, box, h('span', {}, pet.name, note && h('small', {}, note)));
    })));
  function selected() { return boxes.filter(input => input.checked).map(input => input.value); }
  function update() {
    const n = selected().length;
    all.textContent = n === boxes.length ? 'Снять выбор' : 'Выбрать всех';
    count.textContent = 'Выбрано ' + n + ' из ' + boxes.length;
  }
  section.addEventListener('change', update);
  update();
  return { section, selected };
}
