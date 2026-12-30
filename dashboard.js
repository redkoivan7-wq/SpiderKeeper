import { button, displayDate, eventList, h, icon, lastEvent, link, localStamp, muted, panel, recent } from './ui.js';
import { dailyPlan, reminderOccurrence, stockCounts } from './model.js';
import { ru } from './strings.js';
import { environmentAlerts, environmentSummary } from './terraria.js';
import { pathFor } from './collection.js';
import { observations, remainingFeedDays, roundState } from './rounds.js';

function progress(done, total) {
  const ring = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Выполнено сегодня',
    'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-valuetext': done + ' из ' + total },
    h('span', {}, String(done), h('small', {}, '/' + total)));
  ring.style.setProperty('--done', 100 * done / total + '%');
  if (total > 99) ring.classList.add('many');
  return ring;
}

function planPanel(data, actions, plan, now) {
  const today = now.slice(0, 10);
  const round = roundState(data, now);
  const walk = round.steps.length ? (round.pet ? 'Продолжить обход' : 'Итоги обхода') : 'Начать обход';
  const notes = new Map();
  for (const pet of data.pets) {
    if (pet.archived) continue;
    const hint = observations(data, pet, today).find(item => !item.trend);
    if (hint) notes.set(pet.id, { pet, hint });
  }
  const rows = [...notes.values()].map(({ pet, hint }) =>
    h('a', { class: 'today-note', href: '#' + pathFor('pets', pet.id) }, icon(hint.topic === 'molt' ? 'molt' : 'feed'),
      h('span', {}, h('strong', {}, pet.name), h('small', {}, hint.title, hint.date && ' · ' + displayDate(hint.date))), icon('right')));
  const done = data.reminders.map(row => reminderOccurrence(row, today)).filter(item => item?.done);
  const number = done.length + plan.today.length + plan.overdue.filter(item => item.date === today).length;
  const names = new Map(data.pets.map(pet => [pet.id, pet.name]));
  const tasks = (rows, overdue = false) => rows.map(item => {
    const row = item.reminder;
    const name = names.get(row.petId);
    const context = [item.date !== today && displayDate(item.date), overdue && 'Просрочено']
      .filter(Boolean).join(' · ');
    const review = row.feedingDays && notes.get(row.petId)?.hint.topic === 'molt';
    return h('button', { type: 'button', class: 'task' + (overdue ? ' late' : '') + (item.done ? ' done' : ''),
      role: row.feedingDays ? undefined : 'checkbox', 'aria-checked': row.feedingDays ? undefined : String(item.done),
      click: () => { if (review) location.hash = pathFor('pets', row.petId); else actions.toggleReminder(item); } },
      row.feedingDays ? icon('feed') : h('span', { class: 'box' }, item.done && icon('check')),
      h('span', { class: 'task-name' }, name && h('strong', {}, name),
        review ? 'Проверить план кормления' : row.title, context && h('small', {}, context)),
      item.time && h('time', {}, item.time));
  });
  const upcoming = !plan.today.length && !plan.overdue.length;
  return h('section', { class: 'plan' },
    h('div', { class: 'section-head' }, number > 0 && progress(done.length, number),
      h('h2', {}, 'План ухода'), link('Календарь', 'care', 'quiet', 'right')),
    round.total > 0 && h('a', { class: 'start-walk', href: '#round' }, icon('group'), walk,
      h('small', {}, round.steps.length ? round.steps.length + ' / ' + round.total : String(round.total)), icon('right')),
    h('div', { class: 'tasks' }, tasks(plan.overdue, true), tasks(plan.today),
      upcoming && (done.length ? muted('На сегодня всё выполнено') :
        button('Напомнить о задаче', actions.addReminder, 'secondary', 'plus'))),
    rows.length > 0 && h('div', { class: 'today-notes' }, rows.slice(0, 2),
      rows.length > 2 && h('details', {}, h('summary', {}, 'Ещё наблюдений · ' + (rows.length - 2), icon('right')), rows.slice(2))),
    done.length > 0 && h('details', { class: 'fold', open: actions.completedOpen },
      h('summary', {}, icon('check'), 'Выполнено · ' + done.length, icon('right')),
      h('div', { class: 'tasks' }, tasks(done))),
    plan.next.length > 0 && h('details', { class: 'upcoming', open: actions.nextOpen ?? upcoming },
      h('summary', {}, 'Дальше · ' + plan.next.length, icon('right')),
      h('div', { class: 'tasks' }, tasks(plan.next))));
}

export function attention(data) {
  const counts = stockCounts(data);
  const selected = data.settings.feedId;
  const cards = data.terraria.flatMap(item => environmentAlerts(data, item).map(alert => ({
    ...alert, title: item.name, route: pathFor('terraria', item.id), kind: 'climate'
  })));
  for (const feed of data.feeds) {
    const count = counts.get(feed.id) || 0;
    if (selected ? feed.id !== selected : count) continue;
    const days = count ? remainingFeedDays(data, feed.id, count, localStamp().slice(0, 10)) : null;
    const estimate = days === null ? 'В запасе' : 'Дней кормления ≈ ' + (days || 'меньше одного') + ' · по 3 последним дням списаний';
    cards.push({ title: [feed.name, feed.size].filter(Boolean).join(' · '), value: count + ' шт.',
      detail: count ? estimate : 'Запас закончился', symbol: 'feed', kind: count ? 'available' : 'low',
      route: pathFor('feeds', feed.id) });
  }
  return cards;
}

export const alertCards = cards => h('div', { class: 'alerts' }, cards.map(card =>
  h('a', { href: '#' + card.route, class: 'alert-card ' + card.kind }, icon(card.symbol),
    h('b', {}, card.value), h('strong', {}, card.title), h('small', {}, card.detail))));

export function homeView(data, actions, api, cards) {
  const now = localStamp();
  const plan = dailyPlan(data.reminders, now);
  const count = data.pets.filter(pet => !pet.archived).length;
  const word = { one: 'паук', few: 'паука', many: 'пауков' }[new Intl.PluralRules('ru').select(count)];
  const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', weekday: 'short' }).format(new Date());
  const cover = button(icon('camera'), actions.cover, 'round camera');
  cover.setAttribute('aria-label', 'Фото в шапке');
  const tile = (route, name, value, symbol) => h('a', { href: '#' + route },
    icon(symbol), h('span', {}, name), h('strong', {}, value), icon('right'));
  const heading = cards.some(card => card.kind === 'available')
    ? (cards.length > 1 ? 'Замеры и корм' : 'Запас корма') : 'Требует внимания';
  const feedButton = button(data.feeds.length ? 'Выбрать корм' : 'Добавить корм', actions.feed, 'quiet', 'right');
  return [
    h('section', { class: 'hero' },
      data.settings.coverId && api.picture(data.settings.coverId, '', true),
      h('div', { class: 'hero-copy' }, h('h1', { tabindex: '-1' }, 'Сегодня'), h('p', {}, date),
        count ? link(count + ' ' + word, 'pets', 'quiet', 'right') :
          button('Добавить паука', actions.addPet, 'quiet', 'plus')), cover),
    h('div', { class: 'dashboard' },
      h('div', { class: 'stack' }, planPanel(data, actions, plan, now),
        cards.length > 0 && h('section', { class: 'warnings' },
          h('div', { class: 'section-head' }, h('h2', {}, heading), feedButton),
          alertCards(cards))),
      h('div', { class: 'stack' },
        h('section', { class: 'shortcuts' }, h('h2', {}, 'Быстрая запись'),
          h('div', { class: 'shortcut-grid' },
            button(ru.feeding, () => actions.addEvent(undefined, ru.feeding), 'secondary', 'feed'),
            button('Вода', () => actions.addEvent(undefined, 'Вода'), 'secondary', 'water'),
            button('Замер', actions.measure, 'secondary', 'gauge'))),
        h('div', { class: 'panel summary-links' },
          !cards.length && h('div', { class: 'section-head' }, h('h2', {}, 'Запас корма'), feedButton),
          tile('feeds', ru.feeds, data.feeds.length, 'feed'),
          tile('terraria', ru.terraria, data.terraria.length, 'home'),
          tile('analytics', ru.analytics, '', 'journal')))),
    h('div', { class: 'two-up' },
      panel('Последние события', eventList(recent(data.events).slice(0, 4), data), link('Весь дневник', 'care', 'quiet', 'arrow')),
      panel(ru.terraria, data.terraria.length ? h('div', { class: 'home-terra' }, data.terraria.slice(0, 3).map(item =>
        h('article', { class: 'stat' }, link(item.name, pathFor('terraria', item.id), 'quiet'), environmentSummary(data, item))))
        : muted('Добавьте террариум, чтобы видеть его параметры.'), link('Все', 'terraria', 'quiet', 'arrow'))),
    h('details', { class: 'panel home-molts' }, h('summary', {}, 'Последние линьки питомцев'),
      eventList(recent(data.pets.map(pet => lastEvent(data, pet, ru.molt)).filter(Boolean)).slice(0, 5), data))
  ];
}
