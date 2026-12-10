const $ = (selector, root = document) => root.querySelector(selector);
const content = $('#content');
const sections = {
  leads: 'Заявки',
  stats: 'Статистика',
  courses: 'Курсы',
  prices: 'Цены',
  users: 'Команда',
};
const statuses = {
  new: 'Новая',
  contacted: 'Связались',
  scheduled: 'Пробный назначен',
  attended: 'Пробный пройден',
  enrolled: 'Зачислен',
  closed: 'Закрыта',
};
const categories = {
  '2d': '2D-графика',
  '3d': '3D-графика',
  games: 'GameDev',
  ai: 'AI / Нейросети',
  unity: 'Unity для подростков',
};
const kinds = { trial: 'Пробный урок', course: 'Обучение', individual: 'Индивидуально' };
const roles = { admin: 'Администратор', staff: 'Сотрудник' };
const zone = 'Asia/Krasnoyarsk';
const formatDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: zone, dateStyle: 'medium', timeStyle: 'short',
});
const integer = new Intl.NumberFormat('ru-RU');
const money = (value) => `${integer.format(value)} ₽`;

let user;
let page;
let renderId = 0;
let discard = () => true;
const leadFilters = { status: '', kind: '', courseId: '' };
let leadId = null;
let courseId = null;
let statsDays = 30;

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function options(labels, selected, empty) {
  const values = empty ? [['', empty], ...Object.entries(labels)] : Object.entries(labels);
  return values.map(([value, name]) =>
    `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(name)}</option>`,
  ).join('');
}

function datetime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : formatDate.format(date);
}

function appointmentInput(value) {
  if (!value || Number.isNaN(new Date(value).valueOf())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(value));
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function sourceName(value) {
  return ({ telegram: 'Telegram', web: 'Браузер', instagram: 'Instagram' })[value] ?? value;
}

async function api(path, method = 'GET', data) {
  const response = await fetch(`/api/admin${path}`, {
    method,
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && user) showLogin('Сессия истекла. Войдите снова.');
    throw Object.assign(new Error(result.error || 'Не удалось выполнить запрос. Попробуйте ещё раз.'), {
      status: response.status,
    });
  }
  return result;
}

function notice(message = '', error = false) {
  const box = $('#notice');
  box.textContent = message;
  box.hidden = !message;
  box.dataset.error = String(error);
}

function working(form, task) {
  const controls = [...form.querySelectorAll('button:not(:disabled)')];
  controls.forEach((control) => { control.disabled = true; });
  return task().catch((error) => {
    if (!form.isConnected) return;
    notice(error.message, true);
    if (error.status === 409 && ['lead-form', 'course-form'].includes(form.id)) {
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = 'Обновить';
      reload.className = 'quiet';
      reload.addEventListener('click', () => { if (discard()) refresh(); });
      $('#notice').append(document.createTextNode(' '), reload);
    }
  }).finally(() => {
    controls.forEach((control) => { control.disabled = false; });
  });
}

function trackChanges(form) {
  let dirty = false;
  form.addEventListener('input', () => { dirty = true; });
  discard = () => !dirty || window.confirm('Выйти без сохранения изменений?');
  return () => { dirty = false; };
}

function showLogin(message = '') {
  user = null;
  renderId++;
  discard = () => true;
  $('#layout').hidden = true;
  content.replaceChildren();
  $('#identity').textContent = '';
  notice();
  $('#entry').hidden = false;
  $('#login').hidden = false;
  $('#login-status').textContent = message;
}

function showDashboard(session) {
  user = session;
  $('#entry').hidden = true;
  $('#layout').hidden = false;
  $('#identity').innerHTML = `${escape(user.username)}<small>${escape(roles[user.role])}</small>`;
  navigate();
}

function navigate() {
  if (!user) return;
  const requested = location.hash.slice(1);
  const allowed = user.role === 'admin' ? Object.keys(sections) : ['leads', 'stats'];
  const next = allowed.includes(requested) ? requested : 'leads';
  if (requested === 'main' && page) return;
  if (page && next !== page && !discard()) {
    history.replaceState(null, '', `#${page}`);
    return;
  }

  page = next;
  discard = () => true;
  $('#nav').innerHTML = allowed.map((id) =>
    `<a href="#${id}"${page === id ? ' aria-current="page"' : ''}>${sections[id]}</a>`,
  ).join('');
  $('#page-title').textContent = sections[page];
  refresh();
}

async function refresh(message = '') {
  const current = ++renderId;
  const live = () => current === renderId;
  notice(message);
  content.innerHTML = '<p role="status" class="muted">Загрузка…</p>';
  discard = () => true;
  try {
    if (page === 'leads') await showLeads(live);
    else if (page === 'stats') await showStats(live);
    else if (page === 'users') await showUsers(live);
    else await showCatalog(live, page === 'prices');
  } catch (error) {
    if (!live()) return;
    content.innerHTML = '<button type="button" class="quiet">Повторить загрузку</button>';
    $('button', content).addEventListener('click', () => refresh());
    notice(error.message, true);
  }
}

function leadSummary(lead) {
  const price = lead.price;
  const handle = lead.telegramUsername || /^@(\w{3,32})$/.exec(lead.contact)?.[1];
  const account = /^\w{1,32}$/.test(handle ?? '')
    ? `<a href="https://t.me/${handle}" target="_blank" rel="noopener noreferrer">Открыть Telegram</a>`
    : '';
  return `<dl>
    <dt>Контакт</dt><dd>${escape(lead.contact)} ${account}</dd>
    <dt>Запись</dt><dd>${escape(kinds[lead.kind])} · ${escape(lead.courseTitle || 'Помогите выбрать')}</dd>
    ${lead.requestedStart ? `<dt>Дата из примера расписания</dt><dd>${escape(lead.requestedStart.split('-').reverse().join('.'))}</dd>` : ''}
    <dt>Источник</dt><dd>${escape(sourceName(lead.source))}</dd>
    <dt>Создана</dt><dd>${datetime(lead.createdAt)}</dd>
    ${price ? `<dt>Цена при записи</dt><dd>${price.perLesson ? money(price.perLesson) + ' за занятие' : (price.minMonths ? '' : money(price.total) + ' · ') + money(price.monthly) + ' / мес.'}</dd>` : ''}
  </dl>`;
}

function leadDetails(lead, staff) {
  if (!lead) return '<div class="panel muted">Выберите заявку, чтобы открыть её карточку.</div>';
  const assignees = Object.fromEntries(staff.map((person) => [person.username, person.username]));
  if (lead.assignee && !Object.hasOwn(assignees, lead.assignee)) {
    assignees[lead.assignee] = `${lead.assignee} (доступ закрыт)`;
  }
  const statusOptions = lead.kind === 'trial' ? statuses : Object.fromEntries(
    Object.entries(statuses).filter(([key]) => key !== 'scheduled' && key !== 'attended'),
  );
  const historyList = [...(lead.history ?? [])].reverse().map((entry) => `<li>
    <small>${datetime(entry.at)} · ${escape(entry.by || 'ArtForms')}</small>
    <p>${escape(statuses[entry.status] || entry.status)}${entry.assignee ? ` · ${escape(entry.assignee)}` : ''}</p>
    ${entry.appointment ? `<p>Пробный — ${datetime(entry.appointment)}</p>` : ''}
    ${entry.note ? `<p>${escape(entry.note)}</p>` : ''}
  </li>`).join('');

  return `<article class="panel stack">
    <div class="row spread"><h2>${escape(lead.name)}</h2><span class="tag">${escape(statuses[lead.status])}</span></div>
    ${leadSummary(lead)}
    <form id="lead-form">
      <div class="duo">
        <label>Статус<select name="status">${options(statusOptions, lead.status)}</select></label>
        <label>Ответственный<select name="assignee">${options(assignees, lead.assignee ?? '', 'Без ответственного')}</select></label>
      </div>
      <label${lead.kind === 'trial' ? '' : ' hidden'}>Время пробного по Красноярску<input type="datetime-local" name="appointment" value="${appointmentInput(lead.appointment)}"></label>
      <label id="note-label"><span>Заметка</span><textarea name="note" maxlength="4000">${escape(lead.note)}</textarea></label>
      <div class="actions"><button type="submit" class="primary">Сохранить заявку</button></div>
    </form>
    <details open><summary>История заявки</summary>${historyList ? `<ol class="history">${historyList}</ol>` : '<p class="muted">Изменений пока нет.</p>'}</details>
  </article>`;
}

async function showLeads(live) {
  const search = new URLSearchParams(Object.entries(leadFilters).filter(([, value]) => value));
  const [results, all, staff] = await Promise.all([
    api(`/leads${search.size ? `?${search}` : ''}`),
    leadFilters.courseId || leadFilters.kind || leadFilters.status ? api('/leads') : null,
    api('/staff'),
  ]);
  if (!live()) return;

  const values = Object.fromEntries((all ?? results).leads
    .filter((lead) => lead.courseId).map((lead) => [lead.courseId, lead.courseTitle]));
  const lead = results.leads.find((item) => item.id === leadId) ?? results.leads[0];
  leadId = lead?.id ?? null;
  const list = results.leads.map((item) => `<li>
    <button type="button" data-lead="${escape(item.id)}" aria-pressed="${item.id === leadId}">
      <span>${escape(item.name)}</span><small>${escape(statuses[item.status])} · ${escape(item.courseTitle || kinds[item.kind])}</small>
      <small>${datetime(item.createdAt)}</small>
    </button>
  </li>`).join('');
  content.innerHTML = `<div class="stack">
    <div class="panel filters" aria-label="Фильтры заявок">
      <label>Статус<select name="status">${options(statuses, leadFilters.status, 'Все статусы')}</select></label>
      <label>Тип записи<select name="kind">${options(kinds, leadFilters.kind, 'Все типы')}</select></label>
      <label>Направление<select name="courseId">${options(values, leadFilters.courseId, 'Все направления')}</select></label>
    </div>
    <div class="columns">
      <section class="stack" aria-label="Очередь заявок">${list ? `<ul class="list">${list}</ul>` : '<p class="panel muted">Заявок по этим фильтрам нет.</p>'}</section>
      <section id="lead-card" aria-label="Карточка заявки">${leadDetails(lead, staff.users)}</section>
    </div>
  </div>`;
  function bindLeadForm(lead) {
    const form = $('#lead-form');
    if (!form) return;
    const clean = trackChanges(form);
    const updateFields = () => {
      const closed = form.elements.status.value === 'closed';
      $('#note-label span').textContent = closed ? 'Причина закрытия' : 'Заметка';
      form.elements.note.required = closed;
      form.elements.appointment.required = form.elements.status.value === 'scheduled';
    };
    form.elements.status.addEventListener('change', updateFields);
    updateFields();
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = new FormData(form);
      working(form, async () => {
        const appointment = values.get('appointment');
        await api(`/leads/${encodeURIComponent(lead.id)}`, 'PATCH', {
          status: values.get('status'),
          assignee: values.get('assignee') || null,
          appointment: appointment ? new Date(`${appointment}+07:00`).toISOString() : null,
          note: values.get('note'),
          revision: lead.revision,
        });
        if (!live()) return;
        clean();
        refresh('Заявка обновлена.');
      });
    });
  }
  bindLeadForm(lead);
  $('.filters').addEventListener('change', (event) => {
    if (!discard()) {
      event.target.value = leadFilters[event.target.name];
      return;
    }
    leadFilters[event.target.name] = event.target.value;
    refresh();
  });
  content.querySelectorAll('[data-lead]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.lead === leadId || !discard()) return;
    leadId = button.dataset.lead;
    content.querySelectorAll('[data-lead]').forEach((item) =>
      item.setAttribute('aria-pressed', String(item === button)));
    const selected = results.leads.find((item) => item.id === leadId);
    $('#lead-card').innerHTML = leadDetails(selected, staff.users);
    notice();
    bindLeadForm(selected);
    $('#lead-card').scrollIntoView({ block: 'nearest' });
  }));
}

function statsTable(title, first, rows, withViews) {
  const max = Math.max(1, ...rows.map((row) => row.applications));
  return `<section class="panel stack"><h2>${title}</h2>
    ${rows.length ? `<div class="table-wrap"><table aria-label="${title}">
      <thead><tr><th scope="col">${first}</th><th scope="col" class="number">Заявки</th>${withViews ? '<th scope="col" class="number">Просмотры</th>' : ''}</tr></thead>
      <tbody>${rows.map((row) => `<tr>
        <th scope="row">${escape(row.label ?? row.day)}
          ${row.applications ? `<meter aria-label="Заявки" max="${max}" value="${Number(row.applications)}"></meter>` : ''}
        </th>
        <td class="number">${integer.format(row.applications)}</td>
        ${withViews ? `<td class="number">${integer.format(row.views)}</td>` : ''}
      </tr>`).join('')}</tbody>
    </table></div>` : '<p class="muted">Нет данных за этот период.</p>'}
  </section>`;
}

async function showStats(live) {
  const data = await api(`/stats?days=${statsDays}`);
  if (!live()) return;
  const metrics = {
    views: 'Просмотры курсов', applications: 'Заявки', scheduled: 'Назначено пробных',
    attended: 'Прошли пробный', enrolled: 'Зачислено',
  };
  content.innerHTML = `<div class="stack">
    <div class="row spread"><p class="muted">Результаты заявок за выбранный период</p>
      <label>Период<select id="stats-days">${options({ 7: '7 дней', 30: '30 дней', 90: '90 дней' }, String(statsDays))}</select></label>
    </div>
    <div class="panel stats">${Object.entries(metrics).map(([field, label]) =>
      `<div class="metric"><b>${integer.format(field === 'views' ? data.views : data.funnel[field])}</b><small>${label}</small></div>`,
    ).join('')}</div>
    ${statsTable('По направлениям', 'Направление', data.courses, true)}
    ${statsTable('По источникам', 'Источник', data.sources.map((row) => ({ ...row, label: sourceName(row.label) })), false)}
    ${statsTable('По дням', 'День', data.days, true)}
  </div>`;
  $('#stats-days').addEventListener('change', (event) => {
    statsDays = Number(event.target.value);
    refresh();
  });
}

function financingRow(item = {}) {
  return `<div class="financing-row">
    <label>Месяцев<input type="number" name="planMonths" min="1" max="120" value="${escape(item.months)}" required></label>
    <label>₽ в месяц<input type="number" name="planMonthly" min="1" max="10000000" value="${escape(item.monthly)}" required></label>
    <button type="button" class="quiet" data-remove-plan aria-label="Удалить вариант рассрочки">Удалить</button>
  </div>`;
}

function courseEditor(entry, prices) {
  const course = entry.draft ?? entry.published;
  const tab = prices ? 'pricing' : 'details';
  return `<div class="panel stack">
    <h2>${escape(course.title || 'Новый курс')}</h2>
    <div class="mode" aria-label="Поля курса">
      <button type="button" data-edit-tab="details" aria-pressed="${tab === 'details'}">Описание</button>
      <button type="button" data-edit-tab="pricing" aria-pressed="${tab === 'pricing'}">Стоимость</button>
      <button type="button" data-edit-tab="preview" aria-pressed="false">Предпросмотр</button>
    </div>
    <form id="course-form">
      <div id="course-details" class="stack"${prices ? ' hidden' : ''}>
        <div class="duo">
          <label>Название<input name="title" value="${escape(course.title)}" maxlength="100" required></label>
          <label>Категория<select name="category">${options(categories, course.category)}</select></label>
        </div>
        <label>Краткое описание<input name="summary" value="${escape(course.summary)}" maxlength="220" required></label>
        <label>Описание курса<textarea name="description" maxlength="4000" required>${escape(course.description)}</textarea></label>
        <label>Что сделает ученик<textarea name="project" maxlength="500">${escape(course.project)}</textarea></label>
        <label>Программы <small>Через запятую</small><input name="tools" value="${escape(course.tools?.join(', '))}" maxlength="500"></label>
        <label>Изображения для витрины <small>По одной ссылке HTTPS или пути /media/… на строку</small><textarea name="media" maxlength="3000">${escape(course.media?.join('\n'))}</textarea></label>
        <label>Позиция в каталоге<input name="position" type="number" min="0" max="10000" value="${escape(course.position)}" required></label>
      </div>
      <div id="course-pricing" class="stack"${prices ? '' : ' hidden'}>
        <div class="duo">
          <label>Длительность или верхняя граница, месяцев<input type="number" name="months" min="1" max="120" value="${escape(course.months)}" required></label>
          <label>Нижняя граница, месяцев <small>Заполните для диапазона</small><input type="number" name="minMonths" min="1" max="119" value="${escape(course.minMonths)}"></label>
        </div>
        <div class="duo">
          <label>Помесячно, ₽<input type="number" name="monthly" min="1" max="10000000" value="${escape(course.monthly)}" required></label>
          <label>Полная стоимость, ₽ <small>Для диапазона — за максимальный срок</small><input type="number" name="total" min="1" max="100000000" value="${escape(course.total)}" required></label>
        </div>
        <div class="stack">
          <h3>Банковская рассрочка</h3>
          <label>Доступна, условия уточняет школа<select name="bankInstallments"><option value="no">Нет</option><option value="yes"${course.bankInstallments ? ' selected' : ''}>Да</option></select></label>
          <div id="financing" class="stack">${(course.installments ?? []).map(financingRow).join('')}</div>
          <div><button type="button" id="add-plan">Добавить вариант</button></div>
          <p id="finance-warning" class="warning" role="status"></p>
        </div>
      </div>
      <div id="course-preview" class="panel preview stack" hidden></div>
      <div class="actions">
        <button type="submit" value="save" formnovalidate>Сохранить черновик</button>
        <button type="submit" value="publish" class="primary">Опубликовать</button>
        ${entry.published || (entry.revision != null && course.status !== 'archived') ?
          '<button type="button" id="archive" class="danger">В архив</button>' : ''}
      </div>
    </form>
  </div>`;
}

function courseValues(form, id) {
  const values = new FormData(form);
  const payments = values.getAll('planMonthly');
  return {
    id,
    title: values.get('title').trim(),
    category: values.get('category'),
    summary: values.get('summary').trim(),
    description: values.get('description').trim(),
    project: values.get('project').trim(),
    tools: values.get('tools').split(',').map((tool) => tool.trim()).filter(Boolean),
    media: values.get('media').split(/\r?\n/).map((url) => url.trim()).filter(Boolean),
    months: Number(values.get('months')),
    minMonths: Number(values.get('minMonths')) || null,
    bankInstallments: values.get('bankInstallments') === 'yes',
    monthly: Number(values.get('monthly')),
    total: Number(values.get('total')),
    position: Number(values.get('position')),
    installments: values.getAll('planMonths').map((months, index) => ({
      months: Number(months),
      monthly: Number(payments[index]),
    })),
  };
}

function priceWarnings(course) {
  const plans = [{ months: course.months, monthly: course.monthly }, ...course.installments];
  return plans.filter(({ months, monthly }) => months && monthly && course.total && months * monthly !== course.total)
    .map(({ months, monthly }) => `${months} мес. × ${money(monthly)} = ${money(months * monthly)}, полная стоимость — ${money(course.total)}.`);
}

function isSafeMedia(url) {
  return /^\/media\/[a-z\d][a-z\d._/-]*$/i.test(url) || /^https:\/\/[^\s]+$/i.test(url);
}

function previewCourse(course) {
  const media = course.media.find(isSafeMedia);
  return `<h3>Карточка курса</h3>
    ${media ? `<img class="preview-image" src="${escape(media)}" alt="Изображение курса" referrerpolicy="no-referrer">` : ''}
    <h2>${escape(course.title || 'Название курса')}</h2>
    <p>${escape(course.summary)}</p>
    <p class="pre-line">${escape(course.description)}</p>
    ${course.project ? `<p><b>Результат</b> · ${escape(course.project)}</p>` : ''}
    ${course.tools.length ? `<p><b>Программы</b> · ${escape(course.tools.join(', '))}</p>` : ''}
    <p><b>${money(course.monthly)} / мес.</b> · ${course.minMonths ? `${course.minMonths}–${course.months} мес.` : `${course.months} мес. · ${money(course.total)}`}</p>
    ${course.bankInstallments ? '<p>Доступна банковская рассрочка.</p>' : ''}
    ${course.installments.length ? `<ul>${course.installments.map((plan) => `<li>${plan.months} мес. × ${money(plan.monthly)}</li>`).join('')}</ul>` : ''}
    ${priceWarnings(course).map((warning) => `<p class="warning">${escape(warning)}</p>`).join('')}`;
}

function bindCourseEditor(entry, prices, live) {
  const form = $('#course-form');
  const clean = trackChanges(form);
  const preview = $('#course-preview');
  function chooseTab(tab) {
    for (const key of ['details', 'pricing', 'preview']) {
      $(`#course-${key}`).hidden = key !== tab;
      $(`[data-edit-tab="${key}"]`).setAttribute('aria-pressed', String(key === tab));
    }
    if (tab === 'preview') preview.innerHTML = previewCourse(courseValues(form, entry.id));
  }
  function updateWarnings() {
    $('#finance-warning').textContent = priceWarnings(courseValues(form, entry.id)).join(' ');
  }

  content.querySelectorAll('[data-edit-tab]').forEach((button) => {
    button.addEventListener('click', () => chooseTab(button.dataset.editTab));
  });
  form.addEventListener('invalid', (event) => {
    chooseTab(event.target.closest('#course-pricing') ? 'pricing' : 'details');
  }, true);
  form.addEventListener('input', updateWarnings);
  $('#add-plan').addEventListener('click', () => {
    $('#financing').insertAdjacentHTML('beforeend', financingRow());
    form.dispatchEvent(new Event('input'));
    $('#financing').lastElementChild.querySelector('input').focus();
  });
  $('#financing').addEventListener('click', (event) => {
    if (!event.target.hasAttribute('data-remove-plan')) return;
    event.target.closest('.financing-row').remove();
    form.dispatchEvent(new Event('input'));
    $('#add-plan').focus();
  });
  updateWarnings();

  function save(action, course) {
    return working(form, async () => {
      await api(`/courses/${encodeURIComponent(entry.id)}`, 'PUT', {
        course, action, revision: entry.revision,
      });
      if (!live()) return;
      clean();
      const labels = { save: 'Черновик сохранён.', publish: 'Курс опубликован.', archive: 'Курс перемещён в архив.' };
      refresh(labels[action]);
    });
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const action = event.submitter?.value ?? 'save';
    const course = courseValues(form, entry.id);
    if (!course.title) {
      chooseTab('details');
      form.elements.title.focus();
      notice('Укажите название курса.', true);
      return;
    }
    if (course.media.some((url) => !isSafeMedia(url))) {
      chooseTab('details');
      form.elements.media.focus();
      notice('Используйте ссылки HTTPS или пути /media/… для изображений.', true);
      return;
    }
    if (action === 'publish' && priceWarnings(course).length) {
      chooseTab('pricing');
      notice('Проверьте суммы платежей перед публикацией.', true);
      return;
    }
    save(action, course);
  });

  $('#archive')?.addEventListener('click', () => {
    if (window.confirm('Переместить курс в архив? Он исчезнет из каталога, связанные заявки сохранятся.')) {
      save('archive', entry.draft ?? entry.published);
    }
  });
  chooseTab(prices ? 'pricing' : 'details');
}

async function showCatalog(live, prices) {
  const { courses } = await api('/courses');
  if (!live()) return;
  let entry = courses.find((item) => item.id === courseId) ?? courses[0];
  const newEntry = () => ({
    id: crypto.randomUUID(),
    revision: null,
    draft: {
      title: '', category: '3d', summary: '', description: '', project: '', tools: [], media: [],
      position: courses.length, months: '', monthly: '', total: '', installments: [],
    },
  });
  content.innerHTML = `<div class="columns">
    <div class="stack">
      ${prices ? '<p class="muted">Цены в приложении меняются после публикации курса.</p>' : '<button type="button" class="quiet" id="new-course">Создать курс</button>'}
      <ul class="list" aria-label="Каталог">${courses.map((item) => {
        const course = item.draft ?? item.published;
        const state = course.status === 'archived' ? 'В архиве' : item.published ? 'Опубликован' : 'Черновик';
        return `<li><button type="button" data-course="${escape(item.id)}" aria-pressed="false">
          <span>${escape(course.title)}</span><small>${state}${prices && course.monthly ? ` · ${money(course.monthly)} / мес.` : ''}</small>
        </button></li>`;
      }).join('')}</ul>
    </div>
    <section id="course-card" aria-label="Редактирование курса"></section>
  </div>`;
  function showEditor(selected) {
    courseId = selected?.id ?? null;
    content.querySelectorAll('[data-course]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.course === courseId));
    });
    if (!selected) {
      $('#course-card').innerHTML = '<div class="panel muted">В каталоге пока нет курсов.</div>';
      return;
    }
    $('#course-card').innerHTML = courseEditor(selected, prices);
    bindCourseEditor(selected, prices, live);
  }
  showEditor(entry);
  content.querySelectorAll('[data-course]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.course === courseId || !discard()) return;
    entry = courses.find((item) => item.id === button.dataset.course);
    notice();
    showEditor(entry);
  }));
  $('#new-course')?.addEventListener('click', () => {
    if (!discard()) return;
    notice();
    showEditor(newEntry());
    $('#course-form input[name="title"]').focus();
  });
}

function roleSelect(role = 'staff') {
  return `<select name="role">${options(roles, role)}</select>`;
}

async function showUsers(live) {
  const { users } = await api('/users');
  if (!live()) return;
  content.innerHTML = `<div class="stack">
    <section class="panel stack">
      <h2>Добавить сотрудника</h2>
      <form id="create-user">
        <div class="duo">
          <label>Логин<input name="username" autocomplete="off" minlength="3" maxlength="48" required></label>
          <label>Пароль<input name="password" type="password" autocomplete="new-password" minlength="14" maxlength="200" required></label>
        </div>
        <label>Роль${roleSelect()}</label>
        <div><button type="submit" class="primary">Создать учётную запись</button></div>
      </form>
    </section>
    <section class="stack" aria-label="Сотрудники">${users.map((item) => {
      const current = item.id === user.id;
      return `<article class="panel stack">
        <div class="row spread"><h2>${escape(item.username)}${current ? ' <small>Вы</small>' : ''}</h2><span class="tag">${item.active ? 'Активна' : 'Доступ закрыт'}</span></div>
        <form data-user="${escape(item.id)}">
          <div class="duo">
            ${current ? `<p>Роль · ${escape(roles[item.role])}</p>` : `<label>Роль${roleSelect(item.role)}</label>`}
            <label>Новый пароль <small>Оставьте пустым, чтобы сохранить текущий</small><input name="password" type="password" autocomplete="new-password" minlength="14" maxlength="200"></label>
          </div>
          ${current ? '' : `<div class="row"><input id="active-${escape(item.id)}" type="checkbox" name="active" ${item.active ? 'checked' : ''}><label for="active-${escape(item.id)}">Разрешить доступ</label></div>`}
          <div><button type="submit">Сохранить</button></div>
        </form>
      </article>`;
    }).join('')}</section>
  </div>`;
  $('#create-user').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    working(form, async () => {
      await api('/users', 'POST', Object.fromEntries(new FormData(form)));
      if (live()) refresh('Учётная запись создана.');
    });
  });
  content.querySelectorAll('[data-user]').forEach((form) => form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const profile = users.find((item) => String(item.id) === form.dataset.user);
    const current = profile.id === user.id;
    working(form, async () => {
      await api(`/users/${encodeURIComponent(profile.id)}`, 'PATCH', {
        role: current ? profile.role : data.role,
        active: current ? profile.active : data.active === 'on',
        ...(data.password ? { password: data.password } : {}),
      });
      if (!live()) return;
      if (current && data.password) showLogin('Пароль изменён. Войдите с новым паролем.');
      else refresh('Учётная запись обновлена.');
    });
  }));
}

$('#login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = $('button', form);
  button.disabled = true;
  $('#login-status').textContent = 'Проверяем данные…';
  try {
    const { user: session } = await api('/login', 'POST', Object.fromEntries(new FormData(form)));
    form.reset();
    showDashboard(session);
  } catch (error) {
    $('#login-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  if (!discard()) return;
  try {
    await api('/logout', 'POST', {});
    showLogin('Вы вышли из панели.');
  } catch (error) {
    notice(error.message, true);
  }
});

window.addEventListener('hashchange', navigate);
api('/me').then(({ user: session }) => {
  if (session) showDashboard(session);
  else showLogin();
}).catch((error) => showLogin(error.status === 401 ? '' : error.message));
