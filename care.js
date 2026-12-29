import { button, displayDate, eventLabel, eventTypes, h, icon, localStamp, muted } from './ui.js';
import { albumRow, fieldText } from './collection.js';
import { amount, clock, day, feedingPlan, postStock, reviseMeal, same, scheduleMeal, stockCounts } from './model.js';
import { intervalFields, petPicker } from './routine.js';
import { photoOptions, preparePhoto, storeMedia } from './media.js';
import { foodChoices, operation, stockLabel } from './feed.js';
import { labels, ru, signs } from './strings.js';

export function eventEditor(data, api, petId, type = ru.feeding, date, old, bulk = false) {
  if (!data.pets.length) {
    api.notice('Сначала добавьте паука в дневник.');
    return api.addPet();
  }
  const { control, showForm, commit } = api;
  if (bulk && !data.pets.some(pet => !pet.archived)) return api.notice('В коллекции нет активных питомцев.');
  const picker = bulk && petPicker(data);
  const schedule = intervalFields(api);
  const total = h('p', { class: 'wide debit-total', 'aria-live': 'polite' });
  const batchHint = muted('У каждого паука сохранится свой интервал кормления.');
  const now = localStamp();
  const id = old?.id || api.uid();
  const newImageId = api.uid();
  const newDebitId = api.uid();
  const chosen = old?.type || type;
  const kinds = (bulk ? ['Вода', ru.feeding] : [...new Set([...eventTypes, chosen])]).map(item => [item, eventLabel(item)]);
  const kind = control('type', 'Событие', chosen, { choices: kinds });
  const petSelect = control('petId', 'Паук', old?.petId || petId || '', {
    choices: data.pets.map(pet => [pet.id, pet.name + (pet.archived ? ' · архив' : '')]), required: true
  });
  const dateField = control('date', ru.date, old?.date || date || now.slice(0, 10), { type: 'date', required: true });
  const timeField = control('time', ru.time, old ? old.time : now.slice(11), { type: 'time' });
  const detail = control('detail', 'Корм', old?.detail || '');
  const suggestions = foodChoices(detail);
  const counts = stockCounts(data);
  const pick = control('feed', 'Выберите корм', data.settings.feedId || '', { choices: [['', 'Указать другой корм'],
    ...data.feeds.map(feed => [feed.id, stockLabel(feed, counts)])] });
  pick.classList.add('wide');
  const debit = h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'debit' }), 'Списать из запаса');
  const units = control('count', bulk ? 'На каждого, шт.' : 'Списать, шт.', '1', { type: 'number', min: '1', step: '1' });
  const debitHelp = muted('Списание доступно для нового кормления за сегодня.');
  const stock = h('div', { class: 'form-subgroup wide' }, pick, debit, units, total, debitHelp);
  const albumChoices = h('fieldset', { class: 'wide attached-choices' });
  const molting = h('div', { class: 'form-subgroup wide' },
    control('metric', 'Способ измерения', old?.molt?.metric || 'legs', { choices: Object.entries(labels.metric) }),
    control('before', 'Размер до линьки, см', old?.molt?.before ?? '', { type: 'number', min: '.01', step: 'any' }),
    control('after', 'Размер после линьки, см', old?.molt?.after ?? '', { type: 'number', min: '.01', step: 'any' }),
    control('condition', 'Состояние питомца', old?.molt?.condition || ''),
    albumChoices, ...photoOptions(control, 'Прикрепить новое фото'),
    control('captureDate', 'Дата нового фото', '', { type: 'date' }), control('captureCaption', 'Подпись нового фото'));
  const sign = control('sign', 'Наблюдаемый признак', old?.sign || '', { choices: [['', 'Указать в комментарии'], ...signs.map(name => [name, name])] });
  const premolt = h('div', { class: 'form-subgroup wide' }, sign, muted('Наблюдение может иметь разные причины. Диагноз линьки по одному признаку не ставится.'));
  const typeInput = kind.querySelector('select');
  const switcher = bulk && h('div', { class: 'wide batch-kind', role: 'group', 'aria-label': 'Действие' },
    kinds.map(([key, label]) => button(label, () => {
      typeInput.value = key;
      typeInput.dispatchEvent(new Event('change'));
    }, 'secondary', key === 'Вода' ? 'water' : 'feed')));
  kind.hidden = bulk;
  const petInput = petSelect.querySelector('select');
  const dateInput = dateField.querySelector('input');
  const timeInput = timeField.querySelector('input');
  const note = control('note', ru.note, old?.note || '', { type: 'textarea' });
  const summary = h('summary');
  const other = bulk && h('details', { class: 'wide pet-fields batch-details' },
    summary, h('div', { class: 'fields' }, dateField, timeField, note));
  if (bulk) other.addEventListener('invalid', () => { other.open = true; }, true);
  const text = detail.querySelector('input');
  const feedInput = pick.querySelector('select');
  const checkbox = debit.querySelector('input');
  const editedPhotos = new Set(old?.molt?.photoIds || []);
  if (old && ['Температура', 'Влажность'].includes(old.type)) text.value = old.detail.replace(/\s*(°C|%)$/, '');

  function albumOptions() {
    const choices = data.album.filter(photo => photo.petId === petInput.value);
    albumChoices.replaceChildren(h('legend', {}, 'Фото из альбома'),
      ...(choices.length ? choices.map(item => h('label', { class: 'check' },
        h('input', { type: 'checkbox', name: 'attachment', value: item.id, checked: editedPhotos.has(item.id) }),
        [item.date, item.caption].filter(Boolean).join(' · ') || 'Снимок без подписи')) : [muted('У питомца пока нет фотографий.')]));
    for (const box of albumChoices.querySelectorAll('input')) box.addEventListener('change', () => {
      if (box.checked) editedPhotos.add(box.value); else editedPhotos.delete(box.value);
    });
  }

  function toggleGroup(group, hidden) {
    group.hidden = hidden;
    for (const element of group.querySelectorAll('input,select')) element.disabled = hidden;
  }
  function configure() {
    const typ = typeInput.value;
    if (bulk) {
      kinds.forEach(([key], i) => switcher.children[i].setAttribute('aria-pressed', String(key === typ)));
      const date = dateInput.value === now.slice(0, 10) ? 'Сегодня' : displayDate(dateInput.value);
      summary.replaceChildren(icon('clock'), date + ' · ' + timeInput.value + ' · Заметка', icon('right'));
    }
    const temp = typ === 'Температура';
    const rh = typ === 'Влажность';
    const food = typ === ru.feeding || typ === ru.refusal;
    text.type = temp || rh ? 'number' : 'text';
    text.min = rh ? '0' : temp ? '-273.15' : '';
    text.max = rh ? '100' : '';
    text.step = 'any';
    text.required = temp || rh || (typ === ru.feeding && (!feedInput.value || Boolean(old)));
    detail.querySelector('span').textContent = temp ? ru.temperature : rh ? 'Влажность, %' : 'Корм';
    detail.hidden = !food && !temp && !rh;
    toggleGroup(stock, !food || Boolean(old) || !data.feeds.length);
    const fromStock = !stock.hidden && Boolean(feedInput.value);
    if (fromStock) detail.hidden = true;
    text.disabled = detail.hidden;
    suggestions.hidden = !food || fromStock;
    text.placeholder = food ? 'Свой вариант или выберите ниже' : '';
    detail.classList.toggle('wide', food);
    const allowDebit = !stock.hidden && typ === ru.feeding && Boolean(feedInput.value) && dateInput.value === now.slice(0, 10);
    checkbox.disabled = !allowDebit;
    if (!allowDebit) checkbox.checked = false;
    toggleGroup(units, !checkbox.checked);
    units.querySelector('input').required = checkbox.checked;
    debitHelp.hidden = typ !== ru.feeding || allowDebit || !feedInput.value;
    debit.hidden = !allowDebit;
    total.hidden = !bulk || !checkbox.checked;
    if (!total.hidden) total.textContent = 'Всего к списанию · ' +
      (picker.selected().length * Number(units.querySelector('input').value)) + ' шт.';
    const pet = data.pets.find(item => item.id === petInput.value);
    const plan = feedingPlan(data, petInput.value);
    const latest = !bulk && !old && typ === ru.feeding && pet && !pet.archived &&
      !(pet.lastFeeding > dateInput.value) && !data.events.some(row => row.petId === pet.id && row.type === ru.feeding &&
        row.date + row.time > dateInput.value + timeInput.value);
    schedule.configure(latest, dateInput.value, plan, petInput.value);
    batchHint.hidden = !bulk || typ !== ru.feeding || !picker.selected().some(id => feedingPlan(data, id));
    toggleGroup(molting, typ !== ru.molt);
    toggleGroup(premolt, typ !== ru.premolt);
    timeInput.required = typ !== ru.molt && !old;
  }
  typeInput.addEventListener('change', () => { text.value = ''; configure(); });
  feedInput.addEventListener('change', () => { checkbox.checked = false; });
  for (const input of [feedInput, checkbox, dateInput, timeInput]) input.addEventListener('change', configure);
  for (const field of [units, dateInput, timeInput]) field.addEventListener('input', configure);
  if (bulk) picker.section.addEventListener('change', configure);
  petInput.addEventListener('change', () => { albumOptions(); configure(); });
  albumOptions();
  configure();
  showForm(bulk ? 'Массовый уход' : old ? 'Изменить запись ухода' : 'Записать уход', [
    ...(bulk ? [switcher, kind, picker.section] : [petSelect, kind, dateField, timeField]),
    stock, detail, suggestions, ...(bulk ? [batchHint, other] : [schedule.section, molting, premolt, note])
  ], async input => {
    const typed = fieldText(input, 'type');
    const eventDate = day(input.get('date'), true);
    const selected = bulk ? input.getAll('batchPet') : [fieldText(input, 'petId')];
    if (!selected.length) throw new Error('Выберите хотя бы одного питомца.');
    if (bulk && !['Вода', ru.feeding].includes(typed)) throw new Error('Выберите действие.');
    const pet = selected[0];
    const feed = !old && [ru.feeding, ru.refusal].includes(typed) ? data.feeds.find(row => row.id === input.get('feed')) : null;
    const useStock = typed === ru.feeding && eventDate === localStamp().slice(0, 10) && feed && input.has('debit');
    if (input.has('debit') && !useStock) throw new Error('Списание доступно только для кормления за сегодня.');
    const debitCount = useStock ? amount(input.get('count'), 1, Number.MAX_SAFE_INTEGER, true) : null;
    if (useStock && debitCount === null) throw new Error('Укажите количество для списания.');
    let description = detail.hidden ? '' : fieldText(input, 'detail');
    if (feed && !description) description = [feed.name, feed.size].filter(Boolean).join(' · ');
    if (typed === ru.feeding && !description) throw new Error('Укажите корм.');
    if (typed === 'Температура' || typed === 'Влажность') {
      const rh = typed === 'Влажность';
      const measurement = amount(description, rh ? 0 : -273.15, rh ? 100 : Number.MAX_SAFE_INTEGER);
      if (measurement === null) throw new Error('Введите измеренное значение.');
      description = measurement + (rh ? ' %' : ' °C');
    }
    const row = { ...old, id, petId: pet, type: typed, date: eventDate, time: clock(input.get('time')),
      detail: description, note: fieldText(input, 'note') };
    let media;
    if (typed === ru.molt) {
      media = await preparePhoto(input.get('photo'), input.get('encoding') === 'optimized');
      row.molt = { metric: fieldText(input, 'metric'), before: amount(input.get('before'), .01), after: amount(input.get('after'), .01),
        condition: fieldText(input, 'condition'), photoIds: [...input.getAll('attachment'), ...(media ? [newImageId] : [])] };
    } else delete row.molt;
    if (typed === ru.premolt) row.sign = fieldText(input, 'sign');
    else delete row.sign;
    const entries = selected.map((petId, i) => ({ ...row, petId, id: i ? api.uid() : id }));
    const days = input.has('scheduleMeal') ? amount(input.get('feedingDays'), 1, 365, true) : null;
    await commit((current, photoStore) => {
      const index = current.events.findIndex(item => item.id === id);
      if (!old && index >= 0) return;
      if (new Set(selected).size !== selected.length || selected.some(key =>
        !current.pets.some(owner => owner.id === key && (!bulk || !owner.archived)))) {
        throw new Error('Проверьте выбор питомцев. Состав коллекции изменился.');
      }
      if (feed && !same(feed, current.feeds.find(item => item.id === feed.id))) {
        throw new Error('Позиция корма изменилась. Откройте форму заново.');
      }
      if (useStock && debitCount * entries.length > (stockCounts(current).get(feed.id) || 0)) {
        throw new Error('На складе недостаточно корма. Нужно ' + debitCount * entries.length + ' шт.');
      }
      if (old && !same(current.events[index], old)) throw new Error('Запись изменилась в другом окне.');
      const linked = current.stock.filter(entry => entry.eventId === id);
      if (linked.length && typed !== ru.feeding) {
        throw new Error('Запись связана с движением запаса. Можно исправить комментарий, дату или вид корма, сохранив тип «Кормление».');
      }
      if (row.molt?.photoIds.some(photo => photo !== newImageId &&
          !current.album.some(item => item.id === photo && item.petId === pet))) throw new Error('Один из снимков уже недоступен.');
      if (media) {
        current.album.push(albumRow(newImageId, pet, media, day(input.get('captureDate')),
          fieldText(input, 'captureCaption') || 'Линька · ' + eventDate));
        storeMedia(photoStore, media);
      }
      if (old) {
        current.events[index] = row;
        reviseMeal(current, old, row);
        return;
      }
      for (const entry of entries) {
        current.events.push(entry);
        if (typed !== ru.feeding) continue;
        const previous = feedingPlan(data, entry.petId);
        if (!same(previous, feedingPlan(current, entry.petId))) throw new Error('План изменился. Откройте форму заново.');
        const every = bulk ? previous?.feedingDays : days;
        if (every || previous) scheduleMeal(current, entry, every, bulk ? previous?.time : input.get('feedingTime'), api.uid);
        if (useStock) postStock(current, operation(api, 'feeding', null,
          { id: entry.id === id ? newDebitId : api.uid(), feedId: feed.id, eventId: entry.id, delta: -debitCount, note: description }));
      }
    });
    if (bulk) return 'Записано · ' + eventLabel(typed) + ' · ' + entries.length + (useStock ? ' · Списано ' + debitCount * entries.length + ' шт.' : '');
    return media?.warning || (old ? 'Запись обновлена.' : 'Запись добавлена в дневник.');
  }, bulk ? 'Записать' : 'Сохранить');
}
