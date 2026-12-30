import { photoKeys, same } from './model.js';
import { ru } from './strings.js';

export const backupThreshold = 10;
export const initialActivity = () => ({ revision: 0, total: 0, changes: 0, exportedAt: '' });

export function petJournal(data, id) {
  const pet = data.pets.find(item => item.id === id);
  if (!pet) throw new Error('Питомец уже недоступен.');
  const own = rows => rows.filter(row => row.petId === id);
  return {
    schema: data.schema, pets: [pet], events: own(data.events), reminders: own(data.reminders),
    album: own(data.album), growth: own(data.growth), settings: {},
    feeds: [], stock: [], terraria: [], placements: [], environment: [], maintenance: []
  };
}

function description(before, after) {
  const added = after.events.slice(before.events.length);
  const step = after.round?.steps.at(-1);
  const name = id => after.pets.find(pet => pet.id === id)?.name;
  if (added.length) {
    const owners = new Set(added.map(row => row.petId));
    const units = after.stock.slice(before.stock.length).reduce((n, row) => n + (row.kind === 'feeding' ? -row.delta : 0), 0);
    const types = [...new Set(added.map(row => row.type))].join(', ');
    return [owners.size === 1 ? name(added[0].petId) : 'Питомцев ' + owners.size, types,
      units && 'Списано ' + units + ' шт.'].filter(Boolean).join(' · ');
  }
  if (step && !same(before.round, after.round)) return name(step.petId) + (step.tasks ? ' · Задачи выполнены' : ' · Пропущено');
  if (before.round && !after.round) return 'Обход завершён';
  if (!same(before.events, after.events)) return 'Изменение дневника';
  if (!same(before.reminders, after.reminders)) return 'Изменение плана';
  if (!same(before.pets, after.pets)) return 'Изменение коллекции';
  if (!same(before.stock, after.stock)) return ru.feeds;
  if (!same(before.settings, after.settings)) return 'Изменение настроек';
  return 'Последнее изменение';
}

// Keep just one in-memory undo point. All reads and writes below run in the same IDB transaction.
export function applyChange(data, photos, mutate, activity, undo, run) {
  if (undo) {
    if (activity.revision !== undo.revision || !same(data, undo.after)) {
      throw new Error('Данные уже изменились. Отмена недоступна.');
    }
    const original = photoKeys(undo.before);
    for (const id of photoKeys(data)) if (!original.has(id)) photos.delete(id);
    for (const [id, blob] of undo.files) photos.put(blob, id);
    return { data: undo.before, counted: undo.counted };
  }
  const before = structuredClone(data);
  const files = new Map();
  mutate(data, {
    put: (blob, key) => photos.put(blob, key),
    delete(key) {
      const read = photos.get(key);
      read.onsuccess = () => run(() => { if (read.result) files.set(key, read.result); });
      photos.delete(key);
    }
  });
  const { round: previousStep, ...previous } = before;
  const { round: nextStep, ...next } = data;
  const counted = JSON.stringify(previous) !== JSON.stringify(next);
  if (!counted && same(previousStep, nextStep)) return { data, unchanged: true };
  return { data, counted, undo: {
    before, after: data, files, counted, revision: activity.revision + 1, title: description(before, data)
  } };
}
