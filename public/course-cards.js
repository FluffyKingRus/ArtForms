const money = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});
const months = new Intl.PluralRules('ru');
const monthNames = { one: 'месяц', few: 'месяца', many: 'месяцев' };

const categoryArt = {
  '2d': 'school-direction-1.webp',
  '3d': 'school-direction-0.webp',
  games: 'school-direction-2.webp',
  ai: 'school-direction-3.webp',
  unity: 'games-1.webp',
};

const programSkills = {
  '2d': [
    [/иллюстрац/i, 'Иллюстрация'],
    [/концепт/i, 'Концепт-арт'],
    [/персонаж/i, 'Персонажи'],
    [/окружени/i, 'Окружение'],
  ],
  '3d': [
    [/моделир/i, 'Моделирование'],
    [/текстур/i, 'Текстурирование'],
    [/анимац/i, 'Анимация'],
    [/hard surface/i, 'Hard Surface'],
  ],
  gamedev: [
    [/прототип/i, 'Игровой прототип'],
    [/c#/i, 'Программирование на C#'],
    [/график/i, 'Игровая графика'],
    [/модел/i, '3D-модели'],
  ],
  ai: [
    [/промпт|формулировать задачи/i, 'Промпты'],
    [/изображени/i, 'Генерация изображений'],
    [/3d-сцен/i, '3D-сцены'],
    [/видео/i, 'Видео'],
  ],
  unity: [
    [/unity/i, 'Unity'],
    [/механик/i, 'Игровые механики'],
    [/уров(ень|ня|ней|н)/i, 'Игровые уровни'],
  ],
};

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function publishedArt(media) {
  if (typeof media !== 'string') return null;
  if (/^\/media\/[a-z\d][a-z\d._/-]*$/i.test(media) && !media.includes('..') && !media.includes('//')) {
    return '.' + media;
  }
  try {
    const url = new URL(media);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function cardSkills(course, compact) {
  const relevantText = [course.summary, course.description, course.project].filter(Boolean).join(' ');
  const known = Object.hasOwn(programSkills, course.id) ? programSkills[course.id] : [];
  const skills = known.filter(([pattern]) => pattern.test(relevantText)).map(([, label]) => label);
  const tools = Array.isArray(course.tools) ? course.tools : [];
  return (skills.length ? skills : tools).slice(0, compact ? 3 : 4);
}

function cardArt(course, category) {
  const images = Array.isArray(course.media) ? course.media : [];
  const custom = images.map(publishedArt).filter(Boolean).at(-1);
  const asset = categoryArt[category];
  const src = custom || (asset ? `./media/${asset}` : '');
  if (!src) return '';

  return `<figure class="curriculum-card-art">
    <img src="${escape(src)}" alt="" width="900" height="520" loading="lazy" decoding="async">
    ${custom ? '<figcaption>Пример проекта</figcaption>' : ''}
  </figure>`;
}

function card(course, compact) {
  const category = Object.hasOwn(categoryArt, course.category) ? course.category : '';
  const skills = cardSkills(course, compact);
  const title = escape(course.title);
  const heading = compact ? 'h3' : 'h2';
  const duration = `${course.minMonths ? course.minMonths + '–' : ''}${course.months} ${monthNames[months.select(course.months)]}`;
  return `
    <article class="curriculum-card" data-category="${category}">
      ${cardArt(course, category)}
      <div class="curriculum-card-body">
        <div class="curriculum-card-copy">
          <${heading}>${title}</${heading}>
          <p>${escape(course.summary)}</p>
        </div>
        ${skills.length ? `<ul class="curriculum-card-skills" aria-label="Навыки и инструменты">
          ${skills.map(skill => `<li>${escape(skill)}</li>`).join('')}
        </ul>` : ''}
        <dl class="curriculum-card-facts">
          <div>
            <dt>Длительность</dt>
            <dd>${escape(duration)}</dd>
          </div>
          <div>
            <dt>Помесячная оплата</dt>
            <dd>${money.format(course.monthly)}<small> / мес.</small></dd>
          </div>
          ${compact || course.minMonths ? '' : `<div>
            <dt>Весь курс</dt>
            <dd>${money.format(course.total)}</dd>
          </div>`}
        </dl>
        <a class="curriculum-card-link" href="#course/${encodeURIComponent(course.id)}" aria-label="Подробнее о курсе «${title}»">
          Подробнее о курсе <span aria-hidden="true"></span>
        </a>
      </div>
    </article>`;
}

export function renderCourseCards(courses, { compact = false } = {}) {
  if (!courses.length) return '<p class="notice">Актуальные направления можно уточнить в чате школы.</p>';
  return `<div class="curriculum-cards${compact ? ' curriculum-cards-compact' : ''}">
    ${courses.map(course => card(course, compact)).join('')}
  </div>`;
}
