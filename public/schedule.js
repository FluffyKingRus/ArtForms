export const exampleStarts = [
  { courseId: '3d', date: '2027-01-07', capacity: 6, available: 3 },
  { courseId: '2d', date: '2027-01-12', capacity: 6, available: 2 },
  { courseId: 'unity', date: '2027-01-16', capacity: 6, available: 4 },
  { courseId: 'gamedev', date: '2027-01-21', capacity: 6, available: 1 },
  { courseId: 'ai', date: '2027-01-26', capacity: 6, available: 3 },
];

export function exampleStart(courseId, date) {
  return exampleStarts.find(item => item.courseId === courseId && item.date === date);
}

const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayOf = date => Number(date.slice(-2));
export const formatStart = date => dayFormat.format(new Date(date));

function scheduleCalendar(entries, month, selected) {
  const beginning = new Date(Date.UTC(2027, month, 1));
  const dayCount = new Date(Date.UTC(2027, month + 1, 0)).getUTCDate();
  const offset = (beginning.getUTCDay() + 6) % 7;
  const monthKey = beginning.toISOString().slice(0, 7);
  const items = new Set(entries.map(entry => entry.date));
  return `
    <div class="panel start-calendar">
      <div class="calendar-header">
        <button type="button" class="button" data-month="-1" aria-label="Предыдущий месяц">‹</button>
        <h2 class="calendar-month" aria-live="polite">${monthFormat.format(beginning)}</h2>
        <button type="button" class="button" data-month="1" aria-label="Следующий месяц">›</button>
      </div>
      <div class="calendar-grid" role="group" aria-label="Дни стартов курса">
        ${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(label => `<span class="calendar-weekday">${label}</span>`).join('')}
        ${'<span aria-hidden="true"></span>'.repeat(offset)}
        ${Array.from({ length: dayCount }, (_, index) => {
          const day = index + 1;
          const date = `${monthKey}-${String(day).padStart(2, '0')}`;
          if (!items.has(date)) return `<span class="calendar-day">${day}</span>`;
          return `<button type="button" class="calendar-day calendar-event" data-start-day="${date}" aria-label="${formatStart(date)}, есть старт" aria-pressed="${selected === date}">${day}</button>`;
        }).join('')}
      </div>
    </div>`;
}

export function renderSchedule(courses, { view, month, selected }, { escape, applyLink }) {
  const byId = new Map(courses.map(course => [course.id, course]));
  const entries = exampleStarts.filter(entry => byId.has(entry.courseId));
  const visible = view === 'calendar' ? entries.filter(entry => entry.date === selected) : entries;
  const label = view === 'calendar' && selected ? formatStart(selected) : 'Список стартов';
  return `
    <div class="stack schedule">
      <div class="screen-intro title-mark">
        <h1>Запись</h1>
        <p class="subtitle">Выберите курс или пробный урок</p>
      </div>
      <section class="trial-card" aria-labelledby="trial-heading">
        <div class="trial-card-copy">
          <h2 id="trial-heading">Бесплатный пробный урок</h2>
          <p>Поможем выбрать направление</p>
          <a class="button button-primary" href="${applyLink('trial')}" aria-label="Записаться на бесплатный пробный урок">Записаться</a>
        </div>
      </section>
      <section class="stack schedule-starts" aria-labelledby="starts-heading">
        <h2 id="starts-heading">Старты курсов</h2>
        <div class="schedule-switch" role="group" aria-label="Вид расписания">
          <button type="button" class="button" data-schedule-view="list" aria-pressed="${view === 'list'}">Список</button>
          <button type="button" class="button" data-schedule-view="calendar" aria-pressed="${view === 'calendar'}">Календарь</button>
        </div>
        <p class="schedule-note" id="schedule-note"><b>Пример расписания.</b> Даты и количество мест уточнит школа.</p>
        ${view === 'calendar' ? scheduleCalendar(entries, month, selected) : ''}
        <div class="start-list" role="group" aria-label="${label}">
          ${visible.length ? visible.map(entry => `
            <a class="start-card" href="${applyLink('course', entry.courseId, entry.date)}"
              aria-label="Оставить заявку на курс ${escape(byId.get(entry.courseId).title)}"
              aria-describedby="start-description-${entry.courseId}">
              <time class="start-date" datetime="${entry.date}"><b>${dayOf(entry.date)}</b><span>янв.</span></time>
              <div class="start-copy">
                <h3>${escape(byId.get(entry.courseId).title)}</h3>
                <p id="start-description-${entry.courseId}">${entry.available} из ${entry.capacity} мест</p>
              </div>
              <span class="link-chevron" aria-hidden="true"></span>
            </a>`).join('') : `<p class="notice">${view === 'calendar' && month === 0 && entries.length ? 'Выберите отмеченный день, чтобы увидеть курс.' : 'Нет запланированных стартов.'}</p>`}
        </div>
        <div><a class="button button-outline" href="${applyLink('course')}">Записаться без выбора даты</a></div>
      </section>
    </div>`;
}
