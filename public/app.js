import { renderCourseCards } from './course-cards.js?v=studio-1';
import { exampleStart, formatStart, renderSchedule } from './schedule.js?v=studio-1';
import { school, lesson, benefits, teachers } from './school.js';

const main = document.querySelector('#screen');
const action = document.querySelector('#dock-action');
const pagesDemo = location.pathname.endsWith('/public/app.html');
const tg = pagesDemo ? null : window.Telegram?.WebApp;
const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});
const { address, telegram: schoolChat } = school;
const map = 'https://yandex.ru/maps/?text=' + encodeURIComponent(address);
const directions = [
  { key: '2d', label: '2D', stages: ['Эскиз', 'Цвет', 'Детали'] },
  { key: '3d', label: '3D', stages: ['Форма', 'Сетка', 'Материалы'] },
  { key: 'games', label: 'Игры', stages: ['Блокаут', 'Свет', 'Сцена'] },
  { key: 'ai', label: 'AI', stages: ['Задача', 'Черновик', 'Результат'] },
];

let courses = [];
let category = '3d';
let stage = null;
const scheduleState = { view: 'list', month: 0, selected: null };
const seenCourses = new Set();
let confirmation = null;
let pendingRequest = null;

tg?.ready();
tg?.expand();
tg?.setHeaderColor?.('#111111');
tg?.setBackgroundColor?.('#111111');

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function imageUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function courseLink(id) {
  return '#course/' + encodeURIComponent(id);
}

function applyLink(kind, courseId, start) {
  const params = new URLSearchParams({ kind });
  if (courseId) params.set('course', courseId);
  if (start) params.set('start', start);
  return '#apply?' + params;
}

function route() {
  const [path = '', query = ''] = window.location.hash.slice(1).split('?', 2);
  const [routeName, id] = path.split('&', 1)[0].split('/');
  const page = !routeName || routeName.startsWith('tgWebApp') ? 'home' : routeName === 'prices' ? 'courses' : routeName;
  try {
    return { page, id: decodeURIComponent(id ?? ''), query: new URLSearchParams(query) };
  } catch {
    return { page: 'unknown', query: new URLSearchParams() };
  }
}

function duration(months) {
  const plural = new Intl.PluralRules('ru').select(months);
  return `${months} ${{ one: 'месяц', few: 'месяца', many: 'месяцев' }[plural] ?? 'месяца'}`;
}

function track(course) {
  if (pagesDemo || !course || seenCourses.has(course.id)) return;
  seenCourses.add(course.id);
  void fetch('/api/views', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ courseId: course.id }),
    keepalive: true,
  }).then(response => {
    if (!response.ok) seenCourses.delete(course.id);
  }).catch(() => seenCourses.delete(course.id));
}

function benefitsSection() {
  return `
    <section class="section-block" aria-labelledby="benefits-title">
      <h2 id="benefits-title">Что входит в обучение</h2>
      <div class="benefit-grid">
        ${benefits.map(({ title, text }) => `<article class="panel benefit"><h3>${title}</h3><p>${text}</p></article>`).join('')}
      </div>
    </section>`;
}

function individualCard() {
  return `
    <section class="panel personal-offer" aria-label="${lesson.title}">
      <div>
        <h2>${lesson.title}</h2>
        <p>Подготовьтесь к работе в студии, доработайте портфолио или разберите конкретную тему с преподавателем.</p>
      </div>
      <div class="personal-action">
        <p><b>${rubles.format(lesson.price)}</b> <span>за занятие</span></p>
        <a class="button button-outline" href="${applyLink('individual')}">Оставить заявку</a>
      </div>
    </section>`;
}

function gallery(course, direction) {
  const images = (course.media ?? []).map(imageUrl).filter(Boolean);
  const fixed = images.length === 0;
  const labels = fixed || images.length === direction.stages.length
    ? direction.stages
    : images.map((_, index) => `Кадр ${index + 1}`);
  const studioProject = fixed && direction.key === '3d';
  const initialStage = studioProject ? 1 : labels.length - 1;
  const current = Math.min(stage ?? initialStage, labels.length - 1);
  const assetKey = studioProject ? 'studio-3d' : direction.key;
  const image = fixed ? `./media/${assetKey}-${current}.webp` : images[current];
  return `
    <figure class="home-project">
      <img class="gallery-image" src="${escape(image)}" alt="${escape(course.project || course.title)} · ${escape(labels[current])}" width="750" height="400">
      ${labels.length > 1 ? `<div class="stages" role="group" aria-label="Этап проекта">${labels.map((label, index) =>
        `<button type="button" data-stage="${index}" aria-pressed="${index === current}">${escape(label)}</button>`).join('')}</div>` : ''}
      <figcaption class="project-caption">
        <a href="${courseLink(course.id)}"><strong>${escape(course.title)}</strong><span class="link-chevron" aria-hidden="true"></span></a>
        ${fixed ? '<small>Демонстрационный проект</small>' : ''}
      </figcaption>
    </figure>`;
}

function home() {
  const available = directions.filter(item => courses.some(course => course.category === item.key));
  const direction = available.find(item => item.key === category) ?? available[0];
  const course = courses.find(item => item.category === direction?.key);
  track(course);
  return `
    <section class="hero-copy">
      <p class="eyebrow">Офлайн · Красноярск</p>
      <div class="title-mark"><h1>Школа компьютерной графики</h1></div>
      <p class="subtitle">2D, 3D и геймдев с нуля</p>
    </section>
    ${course ? `<section class="home-showcase" aria-label="Что создают на курсах">
      <div class="tabs direction-tabs" role="group" aria-label="Направление">${available.map(item =>
        `<button type="button" data-category="${item.key}" aria-pressed="${item.key === direction.key}">${item.label}</button>`).join('')}</div>
      ${gallery(course, direction)}
    </section>` : '<p class="notice">Актуальные направления можно уточнить в чате школы.</p>'}
    ${courses.length ? `<section class="home-courses" aria-labelledby="course-list">
      <h2 id="course-list">Курсы</h2>
      <ul class="home-course-list">
        ${courses.map(item => `<li><strong>${escape(item.title)}</strong><span>${escape(item.summary)}</span></li>`).join('')}
      </ul>
      <a class="button button-outline" href="#courses">Ознакомиться с курсами <span class="link-chevron" aria-hidden="true"></span></a>
    </section>` : ''}
    <section class="school-format" aria-labelledby="school-format">
      <div class="section-heading">
        <h2 id="school-format">Как проходит обучение</h2>
      </div>
      <ul class="format-facts">
        <li><b>До 6</b><span>человек в группе</span></li>
        <li><b>В классе</b><span>техника и софт школы</span></li>
      </ul>
      <ol class="format-steps">
        <li><span class="step-index" aria-hidden="true">01</span><div><h3>Разбираете тему</h3><p>Преподаватель объясняет приёмы на примерах.</p></div></li>
        <li><span class="step-index" aria-hidden="true">02</span><div><h3>Пробуете на практике</h3><p>Сразу применяете новое в задании.</p></div></li>
        <li><span class="step-index" aria-hidden="true">03</span><div><h3>Дорабатываете проект</h3><p>Получаете обратную связь и вносите правки.</p></div></li>
      </ol>
      <a class="button button-outline" href="#about">Познакомиться со школой <span class="link-chevron" aria-hidden="true"></span></a>
    </section>`;
}

function courseCatalog() {
  return `
    <div class="stack catalog">
      <div class="screen-intro">
        <h1>Курсы</h1>
        <p class="subtitle">Выберите, что хотите создавать. На бесплатном уроке куратор поможет подобрать программу под ваш уровень.</p>
      </div>
      ${courses.length ? renderCourseCards(courses) : `<p class="notice">Уточните актуальные направления <a class="line-link" href="${schoolChat}">в чате школы</a>.</p>`}
      ${individualCard()}
    </div>`;
}

function paymentInfo(course) {
  return `
    <p class="price-major">${rubles.format(course.monthly)} <small>/ мес.</small></p>
    <p class="price-meta">${course.minMonths ? `От ${course.minMonths} до ${duration(course.months)}` : `${duration(course.months)} · ${rubles.format(course.total)} за весь курс`}</p>
    ${course.bankInstallments ? '<p class="price-meta">Доступна банковская рассрочка. Условия уточнит куратор.</p>' : ''}
    ${course.installments?.length ? `<details>
      <summary>Варианты оплаты</summary>
      <dl>${course.installments.map(option =>
        `<div class="dl-row"><dt>Рассрочка на ${duration(option.months)}</dt><dd>${rubles.format(option.monthly)} / мес.</dd></div>`).join('')}</dl>
    </details>` : ''}`;
}

function quote(course) {
  const { months, monthly, total, installments, minMonths } = course;
  return { months, monthly, total, installments, minMonths: minMonths ?? null };
}

function about() {
  return `
    <div class="stack">
      <div class="screen-intro">
        <p class="eyebrow">Офлайн · Красноярск</p>
        <h1>Школа «Арт Формы»</h1>
        <p class="subtitle">Компьютерная графика и разработка игр с нуля. Учитесь на практических заданиях с преподавателями из индустрии.</p>
      </div>
      ${benefitsSection()}
      <section class="section-block" aria-labelledby="teachers-title">
        <h2 id="teachers-title">Преподаватели</h2>
        <div class="teacher-grid">
          ${teachers.map(({ name, role, photo, bio }) => `<article class="teacher-card panel">
            <img src="./media/${photo}" alt="" width="200" height="200" loading="lazy">
            <div><h3>${name}</h3><p class="teacher-role">${role}</p><p>${bio}</p></div>
          </article>`).join('')}
        </div>
      </section>
      <section class="panel stack">
        <h2>Как нас найти</h2>
        <p>${address}</p>
        <p><b>${school.hours}</b><br>Обед с 13:00 до 14:00, воскресенье — выходной.</p>
        <div class="contact-actions">
          <a class="button" href="${map}" target="_blank" rel="noopener">Открыть на карте</a>
          <a class="button" href="tel:${school.phone}">${school.phoneLabel}</a>
        </div>
        <div class="contact-actions">
          <a class="line-link" href="${school.telegram}">Telegram</a>
          <a class="line-link" href="${school.vk}">ВКонтакте</a>
          <a class="line-link" href="${school.site}">Сайт школы</a>
        </div>
        <div class="legal-links">
          <a href="${school.privacy}">Политика конфиденциальности</a>
          <a href="${school.consent}">Обработка персональных данных</a>
        </div>
      </section>
    </div>`;
}

function coursePage(course) {
  track(course);
  const tools = Array.isArray(course.tools) ? course.tools.join(' · ') : course.tools;
  const artIndex = { '3d': 0, '2d': 1, games: 2, ai: 3 }[course.category];
  const image = imageUrl(course.media?.at(-1)) ?? (artIndex !== undefined ? `./media/school-direction-${artIndex}.webp` : null);
  return `
    <div class="stack">
      <a class="line-link screen-back" href="#courses">← Все курсы</a>
      <div class="screen-intro">
        <h1>${escape(course.title)}</h1>
        <p class="subtitle">${escape(course.summary)}</p>
      </div>
      ${image ? `<figure class="gallery"><img class="gallery-image" src="${escape(image)}" alt="${escape(course.project || course.title)}" width="750" height="400"><figcaption class="gallery-caption">${course.media?.length ? 'Пример проекта' : 'Иллюстрация направления'}</figcaption></figure>` : ''}
      <section class="panel stack">
        <h2>Чему вы научитесь</h2>
        <p>${escape(course.description)}</p>
        ${course.project ? `<p><b>Пример проекта</b> · ${escape(course.project)}</p>` : ''}
        ${tools ? `<p><b>Инструменты</b> · ${escape(tools)}</p>` : ''}
      </section>
      <section class="panel price-card">
        <h2>Стоимость</h2>
        ${paymentInfo(course)}
        <div><a class="line-link" href="${applyLink('course', course.id)}">Записаться на курс</a></div>
      </section>
      <details class="panel"><summary>Нужен ли опыт?</summary><p>Можно начать с основ выбранного направления. На пробном уроке вы познакомитесь с программами и преподавателем.</p></details>
    </div>`;
}

const bookingTitles = { trial: 'Бесплатный пробный урок', course: 'Запись на курс', individual: lesson.title };

function application(query) {
  const requestedKind = query.get('kind');
  const type = Object.hasOwn(bookingTitles, requestedKind) ? requestedKind : 'trial';
  const selectedCourse = type === 'individual' ? null : query.get('course');
  const start = type === 'course' && exampleStart(selectedCourse, query.get('start'));
  const startLabel = start ? `Пример старта: ${formatStart(start.date)}. Дату подтвердит школа.` : '';
  if (pagesDemo) {
    const course = courses.find(item => item.id === selectedCourse);
    const title = bookingTitles[type];
    return `
      <div class="stack">
        <div class="screen-intro">
          <h1>${title}</h1>
          ${course ? `<p class="subtitle">${escape(course.title)}</p>` : ''}
          ${startLabel ? `<p class="schedule-note">${startLabel}</p>` : ''}
        </div>
        <div class="panel stack">
          <p>Оставьте контакты в форме школы. Куратор свяжется с вами, уточнит направление и согласует время.</p>
          <div><a class="button button-primary" href="${school.form}">Открыть форму школы</a></div>
          <a class="line-link" href="${schoolChat}">Написать в Telegram</a>
        </div>
      </div>`;
  }
  return `
    <div class="stack">
      <div class="screen-intro">
        <h1>${bookingTitles[type]}</h1>
        <p class="subtitle">Оставьте контакт. Школа свяжется с вами и согласует время.</p>
      </div>
      <form class="panel fields" id="application-form">
        <fieldset>
          <legend class="field-title">Куда записаться?</legend>
          <div class="option-grid">
            <label><input type="radio" name="kind" value="trial" ${type === 'trial' ? 'checked' : ''}> Бесплатный пробный</label>
            <label><input type="radio" name="kind" value="course" ${type === 'course' ? 'checked' : ''}> На курс</label>
            <label><input type="radio" name="kind" value="individual" ${type === 'individual' ? 'checked' : ''}> Индивидуально</label>
          </div>
        </fieldset>
        <div class="field" id="course-field"${type === 'individual' ? ' hidden' : ''}>
          <label for="course">Направление</label>
          <select id="course" name="courseId"${type === 'individual' ? ' disabled' : ''}>
            ${courseOptions(selectedCourse)}
          </select>
        </div>
        ${start ? `<p class="schedule-note" id="start-preference" data-course="${start.courseId}" data-date="${start.date}">${startLabel}</p>` : ''}
        <p class="form-help" id="form-price" aria-live="polite">${formPrice(type, selectedCourse)}</p>
        <div class="field">
          <label for="name">Как к вам обращаться?</label>
          <input id="name" name="name" autocomplete="given-name" required minlength="2" maxlength="80">
        </div>
        <div class="field">
          <label for="contact">Телефон или @имя в Telegram</label>
          <input id="contact" name="contact" required minlength="5" maxlength="80" aria-describedby="contact-help">
          <small id="contact-help">По этому контакту сотрудник школы ответит на заявку.</small>
        </div>
        <label class="consent-label"><input type="checkbox" required> <span>Соглашаюсь на <a href="${school.consent}" target="_blank" rel="noopener">обработку персональных данных</a>.</span></label>
        <p class="message" id="application-error" role="alert"></p>
        <button class="button button-primary button-wide" type="submit">Отправить заявку</button>
      </form>
    </div>`;
}

function courseOptions(selected) {
  return '<option value="">Помогите выбрать</option>' +
    courses.map(course => `<option value="${escape(course.id)}" ${course.id === selected ? 'selected' : ''}>${escape(course.title)}</option>`).join('');
}

function formPrice(type, id) {
  if (type === 'trial') return 'Пробный урок бесплатный.';
  if (type === 'individual') return rubles.format(lesson.price) + ' за занятие.';
  const selected = courses.find(course => course.id === id);
  return selected ? `${rubles.format(selected.monthly)} / мес.${selected.minMonths ? '' : ' · ' + rubles.format(selected.total) + ' за весь курс'}` : '';
}

function selectedStart(form, values) {
  const start = form.querySelector('#start-preference');
  return start && values.get('kind') === 'course' && values.get('courseId') === start.dataset.course ? start.dataset.date : null;
}

function updateFormPrice(form) {
  const individual = form.querySelector('[name="kind"]:checked').value === 'individual';
  form.querySelector('#course-field').hidden = individual;
  form.elements.courseId.disabled = individual;
  const values = new FormData(form);
  const start = form.querySelector('#start-preference');
  if (start) start.hidden = !selectedStart(form, values);
  form.querySelector('#form-price').textContent = formPrice(values.get('kind'), values.get('courseId'));
}

function success(result) {
  return `
    <div class="stack">
      <div class="screen-intro">
        <p class="eyebrow">Заявка № ${escape(result.id)}</p>
        <h1>Заявка принята</h1>
        <p class="subtitle">Сотрудник ArtForms свяжется с вами по указанному контакту, чтобы согласовать время.</p>
      </div>
      <div class="panel stack response">
        <p><b>${bookingTitles[result.kind]}</b></p>
        <p>${escape(result.kind === 'individual' ? rubles.format(lesson.price) + ' за занятие' : result.courseTitle ?? 'Поможем выбрать направление')}</p>
        ${result.notification === 'sent' ? '<p>Подтверждение уже в чате с ботом.</p>' : ''}
        <p>${address}</p>
        <div><a class="line-link" href="${map}" target="_blank" rel="noopener">Открыть на карте</a></div>
      </div>
      <div><a class="button" href="#home">Вернуться на главную</a></div>
    </div>`;
}

function render({ focus = false } = {}) {
  const { page, id, query } = route();
  const course = courses.find(item => item.id === id);
  const active = page === 'course' ? 'courses' : ['courses', 'about', 'apply'].includes(page) ? page : 'home';
  document.body.classList.toggle('project-layout', page === 'home' || page === 'apply');
  main.classList.toggle('home-screen', page === 'home');
  const renderPage = {
    home,
    about,
    courses: courseCatalog,
    course: () => course && coursePage(course),
    apply: () => {
      if (!query.has('kind')) return renderSchedule(courses, scheduleState, { escape, applyLink });
      return confirmation ? success(confirmation) : application(query);
    },
  };
  main.innerHTML = (Object.hasOwn(renderPage, page) && renderPage[page]()) ||
    '<div class="stack"><h1>Раздел не найден</h1><a class="line-link" href="#home">На главную</a></div>';

  const booking = ['home', 'courses', 'about'].includes(page) || (page === 'course' && course);
  action.innerHTML = booking
    ? `<a class="button button-primary button-wide" href="${applyLink('trial', page === 'course' ? course.id : null)}">На бесплатный пробный урок</a>`
    : '';
  for (const tab of document.querySelectorAll('[data-tab]')) {
    if (tab.dataset.tab === active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (focus) {
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

async function submit(form) {
  const values = new FormData(form);
  const course = courses.find(item => item.id === values.get('courseId'));
  const payload = {
    name: String(values.get('name')).trim(),
    contact: String(values.get('contact')).trim(),
    kind: values.get('kind'),
    courseId: course?.id ?? null,
    initData: tg?.initData ?? '',
    requestedStart: selectedStart(form, values),
    ...(course ? { quote: quote(course) } : {}),
  };
  const error = form.querySelector('#application-error');
  if (payload.name.length < 2 || payload.contact.length < 5) {
    error.textContent = 'Проверьте имя и контакт.';
    return;
  }
  const signature = JSON.stringify(payload);
  if (pendingRequest?.signature !== signature) {
    pendingRequest = { signature, id: crypto.randomUUID() };
  }

  const button = form.querySelector('button[type="submit"]');
  error.textContent = '';
  button.disabled = true;
  button.textContent = 'Отправляем…';
  try {
    const response = await fetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, requestId: pendingRequest.id }),
    });
    const data = await response.json();
    if (!response.ok) {
      error.textContent = typeof data.error === 'string' ? data.error : 'Проверьте данные и попробуйте ещё раз.';
      if (response.status === 409) {
        try {
          courses = await fetchCatalog();
          form.elements.courseId.innerHTML = courseOptions(payload.courseId);
          updateFormPrice(form);
        } catch {
          error.textContent += ' Обновите страницу, чтобы снова загрузить каталог.';
        }
      }
      return;
    }
    pendingRequest = null;
    confirmation = data;
    const current = route();
    if (current.page === 'apply' && current.query.has('kind') && form.isConnected) render({ focus: true });
    else confirmation = null;
  } catch {
    error.textContent = 'Связь с сервером прервалась. Попробуйте отправить заявку ещё раз.';
  } finally {
    button.disabled = false;
    button.textContent = 'Отправить заявку';
  }
}

function pick(event) {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.category) {
    category = button.dataset.category;
    stage = null;
    render();
    main.querySelector(`[data-category="${category}"]`)?.focus({ preventScroll: true });
  } else if (button.dataset.stage !== undefined) {
    stage = Number(button.dataset.stage);
    render();
    main.querySelector(`[data-stage="${stage}"]`)?.focus({ preventScroll: true });
  } else if (button.dataset.scheduleView || button.dataset.month || button.dataset.startDay) {
    if (button.dataset.scheduleView) scheduleState.view = button.dataset.scheduleView;
    if (button.dataset.month) {
      scheduleState.month += Number(button.dataset.month);
      scheduleState.selected = null;
    }
    if (button.dataset.startDay) scheduleState.selected = button.dataset.startDay;
    const selector = button.dataset.scheduleView ? '[data-schedule-view="' + button.dataset.scheduleView + '"]'
      : button.dataset.month ? '[data-month="' + button.dataset.month + '"]'
        : '[data-start-day="' + button.dataset.startDay + '"]';
    render();
    main.querySelector(selector)?.focus({ preventScroll: true });
  } else if (button.id === 'retry') {
    void load();
  }
}

let ready = false;
let loading = false;
async function fetchCatalog() {
  if (pagesDemo) return (await import('../catalog.js?v=studio-1')).initialCourses;
  const response = await fetch('/api/catalog', { cache: 'no-store' });
  if (!response.ok) throw new Error('catalog');
  return (await response.json()).courses;
}

async function load() {
  if (loading) return;
  loading = true;
  main.innerHTML = '<p class="notice" role="status">Загружаем направления…</p>';
  try {
    courses = await fetchCatalog();
    ready = true;
    render();
  } catch {
    main.innerHTML = `<div class="stack"><h1>Каталог временно недоступен</h1><div><button id="retry" class="button" type="button">Обновить</button></div><a class="line-link" href="${schoolChat}">Написать школе в Telegram</a></div>`;
  } finally {
    loading = false;
  }
}

main.addEventListener('click', pick);
main.addEventListener('change', event => {
  if (event.target.name === 'kind' || event.target.name === 'courseId') updateFormPrice(event.target.form);
});
main.addEventListener('submit', event => {
  if (event.target.id !== 'application-form') return;
  event.preventDefault();
  if (!event.target.querySelector('button[type="submit"]').disabled) void submit(event.target);
});
window.addEventListener('hashchange', () => {
  if (!ready) return;
  confirmation = null;
  render({ focus: true });
});

void load();
