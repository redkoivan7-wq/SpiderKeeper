import { button, empty, h, heading, icon, link, localStamp, muted, panel } from './ui.js';
import { photoFor, searchSpecies, species, speciesOf } from './catalog.js';
import { feedingPlan, petStatus } from './model.js';
import { editPlan } from './routine.js';

const references = {
  vet: ['Университет Иллинойса · ветеринарный факультет', 'https://vetmed.illinois.edu/pet-health-columns/caring-for-pet-tarantulas/'],
  health: ['SpectrumCare · признаки неблагополучия', 'https://spectrumcare.pet/arachnids/tarantula/care/tarantula-health-check-at-home'],
  molt: ['Tom’s Big Spiders · линька', 'https://tomsbigspiders.com/category/molting/'],
  home: ['Tom’s Big Spiders · террариумы', 'https://tomsbigspiders.com/2014/04/19/tarantula-enclosures-premium-and-diy/'],
  food: ['DFW Reptarium · кормление после линьки', 'https://www.dfwreptarium.com/care-sheets-1/tarantula']
};
const outside = (label, href) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label, icon('external'));
const sources = (...keys) => h('details', { class: 'panel guide-sources' },
  h('summary', {}, 'Источники'), keys.map(key => outside(...references[key])));
const back = () => link('Помощник', 'guide', 'quiet', 'left');
const urgent = () => h('aside', { class: 'guide-warning' }, h('strong', {}, 'Когда нужна срочная помощь'),
  h('p', {}, 'Если паук упал, из раны течёт жидкость, он не держится на лапах или застрял при линьке, сразу свяжитесь с ветеринаром, который принимает паукообразных. Не пытайтесь лечить паука самостоятельно.'));
const habits = [
  ['Не ест', 'Отказ возможен перед линькой или после смены условий. По одному пропуску причину определить нельзя.',
    'Вспомните последнее кормление и переселение. Проверьте воду, грунт и изменения брюшка. Уберите оставшихся насекомых.',
    'Не кормите насильно. Если брюшко заметно сморщилось или появилась слабость, обратитесь к ветеринару.'],
  ['Много паутины', 'Паук может укреплять укрытие или готовить площадку для линьки. Некоторые виды постоянно оплетают декорации.',
    'Посмотрите, где появилась паутина. Проверьте, остались ли доступ к воде и приток воздуха.',
    'Не разрушайте гнездо ради уборки. Если паук слабеет или застрял при линьке, нужна помощь ветеринара.'],
  ['Закрыл вход в нору', 'Уединение бывает частью обычного поведения или подготовки к линьке.',
    'Проверьте поилку и вентиляцию снаружи. Запишите дату, когда паук закрыл вход.',
    'Не раскапывайте нору и не запускайте внутрь корм. При обрушении тяжёлого декора или подозрении на травму срочно позвоните ветеринару.'],
  ['Лежит на спине', 'Так часто начинается линька. Паук может долго лежать неподвижно.',
    'Обеспечьте покой. Наблюдайте через стенку, отметьте время. Уберите живой корм, только если это можно сделать, не тревожа паука.',
    'Не переворачивайте и не трогайте паука. Если видна травма или он застрял в старой оболочке, срочно свяжитесь с ветеринаром.'],
  ['Постоянно ходит по стенкам', 'Древесные виды часто держатся наверху. Наземный паук может исследовать новое жильё или избегать мокрого грунта.',
    'Сверьте тип террариума с видом. Проверьте грунт, укрытие, высоту возможного падения и замеры после последних изменений.',
    'Не сгоняйте паука со стенки. Повторные падения или потеря координации требуют обращения к ветеринару.'],
  ['Сидит у поилки', 'Паук может пить или просто находиться рядом. Одно наблюдение не подтверждает обезвоживание.',
    'Проверьте, есть ли свежая вода в устойчивой неглубокой поилке. Отметьте, как паук передвигается.',
    'Не погружайте паука в воду. При слабости, поджатых лапах или сморщенном брюшке срочно обратитесь к ветеринару.'],
  ['Плотно поджал лапы под себя', 'Если паук при этом не может удерживать тело над грунтом, это тревожный признак.',
    'Сразу позвоните ветеринару по экзотическим животным. Сообщите, когда это началось, были ли падения и когда прошла последняя линька.',
    'Не распрямляйте лапы, не вливайте воду и не ждите следующего кормления.']
];
const lessons = {
  molt: ['Линька', [
    ['Перед линькой', 'Если паук перестал есть и укрылся, отметьте наблюдение. Уберите живых насекомых и оставьте доступ к чистой воде.'],
    ['Во время линьки', 'Не переворачивайте паука, даже если он лежит на спине. Отложите переселение и уборку. Не тяните за старую оболочку.'],
    ['После линьки', 'Дайте покровам и клыкам затвердеть. Не предлагайте корм сразу. Срок зависит от возраста и размера. Не трогайте паука для проверки. При сомнениях спросите ветеринара.'],
    ['Пауза кормления', 'В паспорте нажмите дату с колокольчиком и включите паузу. Она действует только на автоматический план. При следующем кормлении оставьте отметку «Напомнить о следующем кормлении», чтобы начать новый интервал.'],
    ['Как записать', 'В форме ухода выберите «Линька началась», а после выхода из старой оболочки — «Линька завершена». Можно прикрепить фото.']
  ]],
  food: ['Кормление', [
    ['Перед кормлением', 'Проверьте последнюю запись и признаки линьки. Если паук линяет или его покровы ещё мягкие, отложите кормление. Дата в календаре служит напоминанием.'],
    ['Выбор корма', 'Подберите кормовое насекомое подходящего размера из проверенного источника. Начните с добычи меньше паука. Не оставляйте несколько живых насекомых про запас.'],
    ['Если паук не поел', 'Уберите живую добычу, чтобы она не травмировала паука. В дневнике выберите «Отказ от корма». Такой отказ не сдвигает план.'],
    ['Вода и расписание', 'Ежедневно проверяйте неглубокую поилку. Подбирайте интервал с учётом вида, возраста и состояния питомца. После записи кормления проверьте следующую дату.']
  ]]
};

function destination(title, hint, target, symbol) {
  return h('a', { href: '#' + target, class: 'guide-entry' }, icon(symbol),
    h('span', {}, h('strong', {}, title), hint && h('small', {}, hint)), icon('right'));
}

export function guideLink() {
  return destination('Помощник владельца', 'Виды, поведение и памятки', 'guide', 'journal');
}

export function petGuide(data, pet) {
  const match = speciesOf(pet);
  const { latest } = petStatus(data, pet, localStamp().slice(0, 10));
  const molting = ['Линька началась', 'Подготовка к линьке', 'Линька'].includes(latest?.type);
  const topic = molting ? 'molt' : latest?.type === 'Отказ от корма' ? 'signs' : 'food';
  return h('div', { class: 'pet-guide' },
    match ? destination('Особенности моего вида', match.scientific, 'guide/' + match.id + '/' + encodeURIComponent(pet.id), 'spider') :
      destination('Справочник видов', 'Посмотреть все виды', 'guide/kinds', 'spider'),
    destination(molting ? 'Памятка по линьке' : topic === 'signs' ? 'Почему не ест?' : 'Как кормить',
      '', 'guide/' + topic + '/' + encodeURIComponent(pet.id), molting ? 'molt' : 'feed'));
}

function landing() {
  return [heading('Помощник владельца'),
    h('a', { class: 'guide-banner', href: '#guide/kinds' },
      h('small', {}, species.length + ' вида с фото'), h('h2', {}, 'Справочник видов'), h('span', {}, 'Найти своего паука', icon('right'))),
    destination('Что происходит с пауком?', 'Отказ от еды, паутина, поза и другие признаки', 'guide/signs', 'spider'),
    h('h2', {}, 'Памятки'),
    h('div', { class: 'guide-lessons' },
      destination('Линька', 'До, во время и после', 'guide/molt', 'molt'),
      destination('Кормление', 'Корм, вода и интервалы', 'guide/food', 'feed')),
    urgent(), sources('vet', 'health')];
}

function observations() {
  return [h('div', { class: 'stack observations' }, habits.map(([title, ...texts]) =>
    h('details', { class: 'panel' }, h('summary', {}, title),
      texts.map((text, i) => h('div', {}, h('strong', {}, ['Что это может значить', 'Что проверить', 'Чего избегать'][i]), h('p', {}, text)))))),
    urgent(), sources('vet', 'health', 'home', 'molt')];
}

const housing = {
  ground: 'Невысокий террариум с широким дном, мягким грунтом и укрытием из коры.',
  dig: 'Глубокий слой грунта, который держит форму норы. Оставьте низкое укрытие и исключите тяжёлые предметы над ходами.',
  tree: 'Вертикальный террариум со сквозной вентиляцией. Закрепите кору вертикально, оставьте опоры для паутины и место для гнезда наверху.',
  dry: 'Невысокий террариум с сухой поверхностью грунта, устойчивым укрытием и поилкой.',
  web: 'Широкое дно, невысокие ветки и куски коры для закрепления паутинных тоннелей.',
  small: 'Компактный террариум с мелкими вентиляционными отверстиями, укрытием и грунтом для ходов.',
  large: 'Просторное дно, толстый слой мягкого грунта и низкое прочное укрытие. Ограничьте высоту падения.'
};

let query = '';
export function speciesPicker(common, latin, confidence, selected) {
  const name = common.querySelector('input');
  const scientific = latin.querySelector('input');
  const search = h('input', { type: 'search', placeholder: 'Русское или научное название', autocomplete: 'off' });
  const results = h('div', { class: 'species-options' });
  const status = h('small', { role: 'status' });
  function choose(row) {
    const replace = (name.value && name.value !== row.name) || (scientific.value && scientific.value !== row.scientific);
    if (replace && !confirm('Заменить названия вида на «' + row.name + '» и ' + row.scientific + '?')) return;
    if (replace) confidence.querySelector('select').value = 'unknown';
    name.value = row.name;
    scientific.value = row.scientific;
    search.value = '';
    results.replaceChildren();
    status.textContent = 'Названия заполнены. Их можно изменить вручную.';
    if (search.isConnected) {
      scientific.dispatchEvent(new Event('input', { bubbles: true }));
      name.focus();
    }
  }
  function find() {
    const matches = searchSpecies(search.value);
    status.textContent = matches.length ? 'Найдено видов · ' + matches.length : 'Такого вида пока нет. Введите название ниже.';
    results.replaceChildren(...matches.map(row =>
      h('button', { type: 'button', class: 'guide-tile', click: () => choose(row) },
        h('img', { src: photoFor(row), alt: '', loading: 'lazy' }),
        h('span', {}, h('strong', {}, row.name), h('i', {}, row.scientific)))));
  }
  search.onfocus = search.oninput = find;
  search.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      results.firstElementChild?.focus();
    }
  };
  if (selected) choose(selected);
  return h('div', { class: 'wide' }, h('label', {}, 'Выбрать из справочника', search), status, results);
}

function library() {
  const search = h('input', { type: 'search', placeholder: 'Название на русском или латыни',
    value: query, 'aria-label': 'Найти вид', autocomplete: 'off' });
  const results = h('div', { class: 'guide-grid' });
  const count = h('small', { role: 'status' });
  function filter() {
    query = search.value;
    const matches = searchSpecies(query);
    count.textContent = matches.length + ' из ' + species.length;
    results.replaceChildren(...matches.map(row =>
      h('a', { class: 'guide-tile', href: '#guide/' + row.id },
        h('img', { src: photoFor(row), alt: '', loading: 'lazy' }),
        h('span', {}, h('strong', {}, row.name), h('i', {}, row.scientific)))));
    if (!matches.length) results.append(empty('Совпадений нет. Попробуйте часть названия или укажите вид вручную в паспорте.'));
  }
  search.oninput = filter;
  filter();
  return [back(), heading('Справочник видов'), h('div', { class: 'filter-search' }, search, count), results];
}

function speciesPage(row, api, pet) {
  const owner = pet ? '/' + encodeURIComponent(pet.id) : '';
  const tree = row.kind === 'tree';
  const humidity = tree ? 'Умеренная влажность, постоянный воздухообмен. Избегайте застоя сырого воздуха.' :
    row.kind === 'dry' ? 'Преимущественно сухо. Всегда оставляйте чистую воду.' :
      'Верхний слой у взрослого паука может подсыхать. Оставьте небольшой влажный участок без заболачивания.';
  const facts = [
    ['Ареал', row.range], ['Образ жизни', tree ? 'Древесный' : row.kind === 'dig' ? 'Наземный, роет норы' : 'Наземный'],
    ['Размах лап взрослого', row.span + ' см'], ['Опыт владельца', ['Начальный', 'Начальный или средний', 'Средний', 'Для опытных'][row.level]],
    ['Жизнь самки, лет', row.female], ['Жизнь самца, лет', row.male]
  ];
  return [h('div', { class: 'actions' }, link('Все виды', 'guide/kinds', 'quiet', 'left'), pet && petLink(pet)),
    heading(row.name, row.scientific),
    h('div', { class: 'two-up guide-species' },
      h('figure', {}, h('img', { src: photoFor(row), alt: row.scientific }),
        h('figcaption', {}, outside(row.photo.author, row.photo.page), ' · ',
          row.photo.href ? outside(row.photo.license, row.photo.href) : 'Общественное достояние')),
      h('section', { class: 'panel' }, h('h2', {}, 'О виде'), h('p', {}, row.description),
        h('dl', { class: 'facts' }, facts.map(([key, value]) => h('div', {}, h('dt', {}, key), h('dd', {}, value)))),
        !pet && button('Добавить паука этого вида', () => api.addPet(row), 'primary', 'plus'))),
    panel('Содержание', [h('p', {}, housing[row.kind]),
      h('p', {}, 'Ориентир для температуры воздуха — ' + row.temp + ' °C. ' + humidity),
      muted('Ориентиры для взрослых особей. Молодняку могут требоваться другие условия. Размеры и срок жизни приблизительны.'),
      h('p', {}, 'Предлагайте кормовых насекомых по размеру паука. Убирайте несъеденную добычу. Не берите паука в руки. Берегите глаза и кожу. ')]),
    h('div', { class: 'guide-lessons' }, destination('Как кормить', '', 'guide/food' + owner, 'feed'),
      destination('Линька', '', 'guide/molt' + owner, 'molt')),
    h('section', { class: 'panel guide-sources' }, h('h2', {}, 'Источники'),
      outside('World Spider Catalog · название и ареал', row.source),
      outside('The Tarantula Collective · опыт содержания', row.guide),
      outside(...references.vet))];
}

const petLink = pet => link('К питомцу', 'pets/' + encodeURIComponent(pet.id), 'quiet', 'spider');
export function guideView(data, api, id, pet) {
  if (id === 'kinds') return library();
  const speciesRow = species.find(item => item.id === id);
  if (speciesRow) return speciesPage(speciesRow, api, pet);
  const signs = id === 'signs';
  if (!signs && !Object.hasOwn(lessons, id)) return landing();
  const plan = pet && feedingPlan(data, pet.id);
  const body = signs ? observations() : [
    h('div', { class: 'lesson' }, lessons[id][1].map(([title, body], i) =>
      h('section', { class: 'panel' }, h('span', {}, String(i + 1)), h('h2', {}, title), h('p', {}, body)))),
    urgent(), sources('vet', 'health', 'molt', 'food')];
  return [h('div', { class: 'actions' }, back(), pet && petLink(pet)),
    heading(signs ? 'Что происходит с пауком?' : lessons[id][0], signs ? 'Выберите наблюдение. Подсказки не заменяют осмотр ветеринара.' : pet?.name),
    ...(plan ? [button(plan.paused ? 'Изменить паузу' : 'Настроить или приостановить кормление', () => editPlan(data, api, plan), 'secondary', 'bell')] : []),
    ...body];
}
