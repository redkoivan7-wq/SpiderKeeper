import { displayDate, h, muted } from './ui.js';
import { mediaScope, preparePhoto, releaseMedia } from './media.js';
import { stockCounts } from './model.js';
import { editFeed, stockLabel } from './feed.js';

export function chooseCover(data, api) {
  let scope;
  const old = data.settings.coverId || '';
  const upload = api.control('cover', 'С телефона или компьютера · до 20 МБ', '', {
    type: 'file', accept: 'image/*,.heic,.heif'
  });
  const input = upload.querySelector('input');
  const preview = h('div', { class: 'cover-preview wide', 'aria-hidden': 'true' });
  const filePreview = h('img', { alt: '' });
  let localUrl;
  const clearUrl = () => {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = undefined;
  };
  const names = new Map(data.pets.map(pet => [pet.id, pet.name]));
  const options = [['', 'Стандартная обложка']];
  if (old) options.push(['current', 'Текущая обложка']);
  for (const [index, item] of data.album.entries()) {
    options.push([String(index), [names.get(item.petId), item.caption, item.date && displayDate(item.date), '№' + (index + 1)]
      .filter(Boolean).join(' · ')]);
  }
  const album = api.control('coverSource', 'Обложка или фото из альбома', old ? 'current' : '', { choices: options });
  album.classList.add('wide');
  const select = album.querySelector('select');
  const sourceUpload = h('option', { value: 'upload', disabled: true, hidden: true }, 'Загруженное фото');
  select.append(sourceUpload);
  const show = () => {
    clearUrl();
    scope?.dispose();
    scope = mediaScope(api.readFile);
    const item = data.album[select.value];
    const key = select.value === 'current' ? old : item?.originalId;
    preview.replaceChildren(key ? scope.picture(key, '', true) : h('img', { alt: '', src: './assets/tropical.webp' }));
  };
  select.onchange = () => { input.value = ''; show(); };
  input.onchange = () => {
    if (!input.files.length) { select.value = old ? 'current' : ''; return show(); }
    clearUrl();
    localUrl = URL.createObjectURL(input.files[0]);
    filePreview.src = localUrl;
    preview.replaceChildren(filePreview);
    select.value = 'upload';
  };
  show();
  filePreview.onerror = () => { if (filePreview.isConnected) preview.replaceChildren(muted('Предпросмотр недоступен. Попробуйте JPEG.')); };
  const hint = muted('Для шапки сохранится отдельная копия на устройстве. Оригинал в альбоме останется без изменений.');
  api.showForm('Фото в шапке', [preview, album, upload, hint], async values => {
    const file = values.get('cover');
    const source = values.get('coverSource');
    if (file?.name && !file.size) throw new Error('В выбранном файле нет изображения.');
    if (!file?.size && source === 'current') return 'Обложка не изменилась.';
    const key = data.album[source]?.originalId;
    const blob = file?.size ? file : key ? await api.readFile(key) : null;
    if (key && !blob) throw new Error('Снимок недоступен. Выберите другое фото.');
    const media = blob && await preparePhoto(blob, true);
    await api.commit((current, photos) => {
      if ((current.settings.coverId || '') !== old) throw new Error('Обложка изменена в другом окне. Откройте настройки заново.');
      if (media) photos.put(media.original, media.originalId);
      current.settings.coverId = media?.originalId || '';
      releaseMedia(current, photos, [old]);
    });
    return media ? 'Фото в шапке обновлено.' : 'Стандартная обложка восстановлена.';
  });
  document.getElementById('dialog').addEventListener('close', () => {
    clearUrl();
    scope.dispose();
  }, { once: true });
}

export function chooseFeed(data, api) {
  if (!data.feeds.length) return editFeed(api, null, true);
  const counts = stockCounts(data);
  const picker = api.control('feedId', 'Показывать на главной', data.settings.feedId || '', {
    choices: [['', 'Все позиции без запаса'], ...data.feeds.map(feed => [feed.id, stockLabel(feed, counts)])]
  });
  picker.classList.add('wide');
  api.showForm('Выбрать корм', [picker, muted('Выбранный корм будет предложен при кормлении. Списание нужно отметить отдельно.')],
    async input => {
      const feedId = input.get('feedId');
      await api.commit(current => { current.settings.feedId = feedId; });
      return 'Выбор корма сохранён.';
    });
}
