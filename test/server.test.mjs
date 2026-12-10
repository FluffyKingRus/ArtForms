import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { makeServer } from '../server.mjs';

test('catalog, enrollment, staff workflow, accounting and publishing', async context => {
  const adminPassword = 'temporary-test-password';
  const server = makeServer({ password: adminPassword });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function api(path, { method = 'GET', body, cookie, origin } = {}) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], data: await response.json() };
  }
  async function login(username, password) {
    const result = await api('/api/admin/login', { method: 'POST', body: { username, password }, origin: base });
    assert.equal(result.status, 200);
    return result.cookie;
  }
  const guest = await api('/api/admin/leads');
  assert.equal(guest.status, 401);
  const admin = await login('admin', adminPassword);
  const editor = (path, options = {}) => api('/api/admin' + path, { ...options, cookie: admin });
  const employee = await editor('/users', {
    method: 'POST', body: { username: 'operator', password: adminPassword, role: 'staff' },
  });
  assert.equal(employee.status, 201);
  const staff = await login('operator', adminPassword);
  assert.equal((await api('/api/admin/courses', { cookie: staff })).status, 403);
  const csrf = await editor('/users', { method: 'POST', body: {}, origin: 'https://other.invalid' });
  assert.equal(csrf.status, 403);

  const { courses } = (await api('/api/catalog')).data;
  assert.equal(courses.length, 4);
  const original = courses.find(course => course.id === '3d');
  assert.equal(original.total, 252000);
  assert.equal(original.minMonths, 3);
  assert.equal(original.bankInstallments, true);
  assert.equal((await api('/api/views', { method: 'POST', body: { courseId: '3d' } })).status, 200);

  const application = {
    requestId: 'test-application-1234567', kind: 'trial', courseId: '3d',
    name: 'Тест', contact: '@example_user',
  };
  const submit = input => api('/api/applications', { method: 'POST', body: input });
  const receipt = await submit(application);
  assert.equal(receipt.status, 201);
  assert.equal(receipt.data.courseTitle, original.title);
  assert.deepEqual((await submit(application)).data, receipt.data);
  const leadId = receipt.data.id;
  const list = await api('/api/admin/leads?status=new&kind=trial&courseId=3d', { cookie: staff });
  assert.equal(list.data.leads.length, 1);
  assert.equal(list.data.leads[0].price.total, original.total);

  const schedule = {
    status: 'scheduled', assignee: 'operator', appointment: '2026-12-10T18:00:00+07:00',
    note: 'Согласовано', revision: 1,
  };
  const updateLead = body => api('/api/admin/leads/' + leadId, { method: 'PATCH', body, cookie: staff });
  const scheduled = await updateLead(schedule);
  assert.equal(scheduled.data.lead.appointment, '2026-12-10T11:00:00.000Z');
  assert.equal(scheduled.data.lead.history.length, 2);
  assert.equal((await updateLead(schedule)).status, 409);
  const attended = await updateLead({ ...schedule, revision: 2, status: 'attended' });
  assert.equal(attended.status, 200);
  assert.equal((await updateLead({ ...schedule, revision: 3, status: 'enrolled' })).status, 200);
  const stats = (await api('/api/admin/stats?days=30', { cookie: staff })).data;
  assert.equal(stats.views, 1);
  assert.deepEqual(stats.funnel, { applications: 1, scheduled: 1, attended: 1, enrolled: 1 });

  const edit = (action, course, revision) => editor('/courses/3d', {
    method: 'PUT', body: { action, course, revision },
  });
  const course = { ...original, total: 240000, monthly: 13333, installments: [] };
  assert.equal((await edit('publish', course, 1)).status, 400);
  const draft = await edit('save', course, 1);
  assert.equal(draft.data.entry.draft.total, 240000);
  assert.equal(draft.data.entry.published.total, 252000);
  course.monthly = 13000;
  course.total = 234000;
  assert.equal((await edit('publish', course, 2)).data.entry.published.total, 234000);
  assert.equal((await submit({ ...application, requestId: 'another-request-321', quote: original })).status, 409);
  const courseRequest = { ...application, kind: 'course', requestId: 'another-request-321', quote: course };
  assert.equal((await submit({ ...courseRequest, requestedStart: '2027-01-12' })).status, 400);
  const datedBooking = await submit({ ...courseRequest, requestedStart: '2027-01-07' });
  assert.equal(datedBooking.status, 201);
  const recent = (await editor('/leads?kind=course')).data.leads[0];
  assert.equal(recent.requestedStart, '2027-01-07');
  assert.equal(recent.appointment, null);
  assert.equal((await edit('archive', course, 3)).status, 200);
  const updatedCatalog = (await api('/api/catalog')).data.courses;
  assert.equal(updatedCatalog.some(item => item.id === '3d'), false);
  assert.equal((await submit({ ...application, requestId: 'another-request-456' })).status, 409);
  const oldLead = (await editor('/leads')).data.leads.find(item => item.id === leadId);
  assert.equal(oldLead.price.total, 252000);

  const personal = await submit({ ...application, requestId: 'individual-request-123', courseId: null, kind: 'individual' });
  assert.equal(personal.status, 201);
  const individual = (await editor('/leads?kind=individual')).data.leads[0];
  assert.equal(individual.courseTitle, 'Индивидуальные занятия');
  assert.equal(individual.price.perLesson, 2500);

  assert.equal((await editor('/users/' + employee.data.user.id, { method: 'PATCH', body: { active: false } })).status, 200);
  assert.equal((await api('/api/admin/leads', { cookie: staff })).status, 401);
});

test('Telegram booking authenticates the visitor and delivers one confirmation', async context => {
  const { createHmac } = await import('node:crypto');
  const botToken = '12345:test_token';
  const webhookSecret = 'test-secret-32-characters-0000000';
  const server = makeServer({ botToken, webhookSecret, publicUrl: 'https://artforms.example/', requireTelegram: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const realFetch = fetch;
  const messages = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/api\.telegram\.org\/.*\/sendMessage$/);
    messages.push(JSON.parse(options.body));
    return Response.json({ ok: true, result: true });
  });
  const body = { name: 'Тест', kind: 'trial', requestId: 'telegram-fake-request', courseId: '3d' };
  const submit = initData => realFetch(base + '/api/applications', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, initData }),
  });
  assert.equal((await submit('')).status, 401);
  assert.equal((await submit('hash=forged')).status, 401);
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)), user: '{"id":102938,"username":"artforms_test"}',
  });
  const check = [...fields].map(([key, value]) => `${key}=${value}`).sort().join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  fields.set('hash', createHmac('sha256', key).update(check).digest('hex'));
  const accepted = await submit(fields.toString());
  assert.equal(accepted.status, 201);
  const receipt = await accepted.json();
  assert.ok(['sent', 'pending'].includes(receipt.notification));
  const duplicate = await submit(fields.toString());
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).notification, 'sent');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].chat_id, 102938);
  assert.match(messages[0].text, new RegExp(receipt.id));
  const webhook = await realFetch(base + '/api/telegram/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'wrong' },
    body: '{}',
  });
  assert.equal(webhook.status, 403);
});
