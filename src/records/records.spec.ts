import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';

// Runs against a real PostgreSQL database. Accounts created here are removed afterwards.
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to an empty test database before running the tests.');
process.env.DATABASE_URL = databaseUrl;

const PASSWORD = 'Correct horse battery 1!';
const domain = `${randomUUID()}.example.com`;
/** What a record has when its optional details are left out. */
const noDetails = {
  provider: null, issueDate: null, responsibleEmail: null, renewalCost: null, autoRenew: false, renewalUrl: null,
};
const input = {
  name: 'example.com', itemType: 'Domain', expiryDate: '2099-03-31', recipients: ['asha@example.com'], daysBefore: [15, 7, 1],
};
let app: INestApplication;
let db: Pool;
let baseUrl: string;

async function call(method: string, path: string, token?: string, body?: object) {
  const response = await fetch(`${baseUrl}/api/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function signup(user: string) {
  const { body } = await call('POST', 'auth/signup', undefined, {
    projectName: `Project ${user}`, name: user, email: `${user}@${domain}`, password: PASSWORD,
  });
  return { token: body.token as string, userId: body.user.id as string, projectId: body.user.project.id as string };
}

before(async () => {
  const { AppModule } = await import('../app.module');
  const { configureApp } = await import('../configure-app');
  app = await NestFactory.create(AppModule, { logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
  db = new Pool({ connectionString: databaseUrl });
});

after(async () => {
  await db?.query(`DELETE FROM projects WHERE id IN (SELECT project_id FROM users WHERE email LIKE $1)`, [`%@${domain}`]);
  await db?.query(`DELETE FROM users WHERE email LIKE $1`, [`%@${domain}`]);
  await db?.end();
  await app?.close();
});

test('a project user can add a record, and it is listed by soonest expiry', async () => {
  const { token, userId, projectId } = await signup('add');
  const { status, body } = await call('POST', 'records', token, { ...input, name: ' example.com ', notes: ' Auto-renew off ' });
  assert.equal(status, 201);
  const { id, createdAt, ...rest } = body;
  assert.deepEqual(rest, {
    ...input, ...noDetails, reminderTime: '10:00', remindAfterExpiry: false, notes: 'Auto-renew off', oneTimeReminderDate: null, isActive: true, lastManualReminderAt: null, history: [],
  });
  assert.ok(Math.abs(Date.now() - Date.parse(createdAt)) < 60_000);

  await call('POST', 'records', token, { ...input, name: 'Sooner', expiryDate: '2098-01-01' });
  const list = await call('GET', 'records', token);
  assert.deepEqual(list.body.map((r: { name: string }) => r.name), ['Sooner', 'example.com']);
  const { rows: [row] } = await db.query(
    `SELECT project_id, created_by, expiry_date::text FROM records WHERE id = $1`, [id],
  );
  assert.deepEqual(row, { project_id: projectId, created_by: userId, expiry_date: '2099-03-31' });
});

test('invalid records are refused', async () => {
  const { token } = await signup('invalid');
  const bad = [
    { name: ' ' }, { name: '---' }, { itemType: '@@' }, { name: 'x'.repeat(101) }, { itemType: '' }, { itemType: 'x'.repeat(51) }, { notes: 'x'.repeat(501) },
    { recipients: undefined }, { recipients: [] }, { recipients: ['nope'] }, { recipients: 'asha@example.com' },
    { recipients: Array.from({ length: 11 }, (_, i) => `p${i}@example.com`) },
    ...[[], [0], [366], [1.5], [null], ['7'], 'x', null, Array.from({ length: 11 }, (_, i) => i + 1)].map((daysBefore) => ({ daysBefore })),
    { provider: 'x'.repeat(81) }, { issueDate: 'soon' }, { issueDate: '2099-04-01' }, { autoRenew: 'yes' },
    { responsibleEmail: 'nope' }, { responsibleEmail: 'other@example.com' },
    { renewalCost: -1 }, { renewalCost: 1.234 }, { renewalCost: '2000' }, { renewalCost: 1e10 },
    { renewalUrl: `https://example.com/${'x'.repeat(481)}` }, { recipients: [`${'x'.repeat(60)}@${domain}`] },
    { renewalUrl: 'example.com' }, { renewalUrl: 'javascript:alert(1)' }, { renewalUrl: 'ftp://example.com' },
    { oneTimeReminderDate: 'soon' }, { oneTimeReminderDate: '2020-01-01' }, { oneTimeReminderDate: input.expiryDate },
    ...['', 'soon', '2027-02-30', '2027-13-01', '0227-03-31', '2027-03-31T10:00:00Z', null].map((expiryDate) => ({ expiryDate })),
  ];
  for (const change of bad) {
    assert.equal((await call('POST', 'records', token, { ...input, ...change })).status, 400, JSON.stringify(change).slice(0, 60));
  }
  assert.equal((await call('POST', 'records', token, { ...input, expiryDate: '2028-02-29' })).status, 201);
  assert.equal((await call('GET', 'records', token)).body.length, 1);
});

test('a new type is added once to the project, and stays private to it', async () => {
  const a = await signup('types-a');
  const b = await signup('types-b');
  const add = (itemType: string) => call('POST', 'records', a.token, { ...input, name: randomUUID(), itemType });
  assert.equal((await add('domain')).body.itemType, 'Domain');
  const results = await Promise.all([add('Licence %'), add('LICENCE %'), add('licence %')]);
  assert.deepEqual(results.map((r) => r.status), [201, 201, 201]);
  assert.equal(new Set(results.map((r) => r.body.itemType)).size, 1);

  const own = (await call('GET', 'item-types', a.token)).body;
  assert.equal(own.length, 4);
  assert.ok(own.includes(results[0].body.itemType));
  assert.deepEqual((await call('GET', 'item-types', b.token)).body, ['Domain', 'Server', 'SSL certificate']);
});

test('changing the expiry date keeps the previous one, and other changes do not add history', async () => {
  const { token, userId } = await signup('renew');
  const { id } = (await call('POST', 'records', token, { ...input, notes: 'Keep' })).body;
  const renamed = await call('PATCH', `records/${id}`, token, { ...input, name: 'Renamed', itemType: 'Server' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.itemType, 'Server');
  assert.equal(renamed.body.notes, 'Keep');
  assert.deepEqual(renamed.body.history, []);

  await call('PATCH', `records/${id}`, token, { ...input, expiryDate: '2028-03-31' });
  const { body } = await call('PATCH', `records/${id}`, token, { ...input, expiryDate: '2029-03-31', notes: '' });
  assert.equal(body.expiryDate, '2029-03-31');
  assert.equal(body.notes, null);
  assert.deepEqual(
    body.history.map((h: { previousExpiryDate: string; newExpiryDate: string }) => [h.previousExpiryDate, h.newExpiryDate]),
    [['2028-03-31', '2029-03-31'], ['2099-03-31', '2028-03-31']],
  );
  const { rows } = await db.query(`SELECT DISTINCT created_by FROM expiry_history WHERE record_id = $1`, [id]);
  assert.deepEqual(rows, [{ created_by: userId }]);
  assert.equal((await call('PATCH', `records/${id}`, token, { ...input, expiryDate: 'soon' })).status, 400);
});

test('two services of a project cannot have the same name and type, ignoring case', async () => {
  const { token, projectId } = await signup('names');
  const other = await signup('names-other');
  const add = (name: string, as = token) => call('POST', 'records', as, { ...input, name });
  const first = await add('Mail server');
  const second = await add('Web server');
  assert.deepEqual([first.status, second.status], [201, 201]);

  const again = await add(' MAIL   SERVER ');
  assert.equal(again.status, 409);
  assert.ok(JSON.stringify(again.body).includes('A service with this name and type already exists in this project.'));
  const rename = (id: string, name: string) => call('PATCH', `records/${id}`, token, { ...input, name });
  assert.equal((await rename(second.body.id, 'mail server')).status, 409);
  // A service can keep its own name or change only its case, and other projects can use it too.
  assert.equal((await rename(first.body.id, 'MAIL server')).status, 200);
  assert.equal((await add('Mail server', other.token)).status, 201);

  // The same name is fine for another type, until the type is changed to match.
  const certificate = await call('POST', 'records', token, { ...input, name: 'Mail server', itemType: 'SSL certificate' });
  assert.equal(certificate.status, 201);
  assert.equal((await rename(certificate.body.id, 'Mail server')).status, 409);

  const race = await Promise.all([add('Race'), add('race'), add('RACE')]);
  assert.deepEqual(race.map(({ status }) => status).sort(), [201, 409, 409]);

  // Services that shared a name before this rule can still be changed.
  await db.query(`UPDATE records SET name = 'Web server' WHERE project_id = $1 AND name <> 'Web server'`, [projectId]);
  assert.equal((await rename(second.body.id, 'Web server')).status, 200);
});

test('a new expiry date must be at least 7 days away, but an unchanged one can stay', async () => {
  const { token } = await signup('soon');
  const day = (days: number) => new Date(Date.now() + 5.5 * 60 * 60 * 1000 + days * 86_400_000).toISOString().slice(0, 10);
  const add = (name: string, expiryDate: string) => call('POST', 'records', token, { ...input, name, expiryDate });
  assert.equal((await add('Past', '2000-01-01')).status, 400);
  const soon = await add('Soon', day(6));
  assert.equal(soon.status, 400);
  assert.ok(JSON.stringify(soon.body).includes('The expiry date must be at least 7 days from today.'));
  const { status, body: { id } } = await add('Service', day(7));
  assert.equal(status, 201);

  await db.query('UPDATE records SET expiry_date = $2 WHERE id = $1', [id, day(-10)]);
  const save = (expiryDate: string) => call('PATCH', `records/${id}`, token, { ...input, name: 'Renamed', expiryDate });
  assert.equal((await save(day(-10))).status, 200);
  assert.equal((await save(day(-9))).status, 400);
  const renew = (expiryDate: string) => call('POST', `records/${id}/renew`, token, { expiryDate });
  assert.equal((await renew(day(6))).status, 400);
  assert.equal((await renew(day(7))).status, 200);
});

test('two changes at once leave an unbroken history', async () => {
  const { token } = await signup('race');
  const { id } = (await call('POST', 'records', token, input)).body;
  await Promise.all(['2028-01-01', '2029-01-01'].map((expiryDate) => call('PATCH', `records/${id}`, token, { ...input, expiryDate })));
  const { rows } = await db.query(`SELECT previous_expiry_date::text AS p FROM expiry_history WHERE record_id = $1`, [id]);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((r) => r.p === '2099-03-31').length, 1);
});

test('records of another project can be neither seen nor changed', async () => {
  const owner = await signup('owner');
  const other = await signup('other');
  const { id } = (await call('POST', 'records', owner.token, input)).body;
  assert.deepEqual((await call('GET', 'records', other.token)).body, []);
  assert.equal((await call('GET', `records/${id}`, other.token)).status, 404);
  assert.equal((await call('PATCH', `records/${id}`, other.token, { ...input, name: 'Hijacked' })).status, 404);
  assert.equal((await call('GET', `records/${id}`, owner.token)).body.name, input.name);
  assert.equal((await call('GET', 'records/not-a-uuid', owner.token)).status, 404);
  // A project named in the request is ignored.
  await call('POST', 'records', other.token, { ...input, projectId: owner.projectId });
  assert.equal((await call('GET', 'records', owner.token)).body.length, 1);
});

test('visitors and the superadmin, who has no project, are refused', async () => {
  const { hashPassword } = await import('../auth/password');
  await db.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', $1, $2, 'superadmin')`, [
    `admin@${domain}`, await hashPassword(PASSWORD),
  ]);
  const { token } = (await call('POST', 'auth/login', undefined, { email: `admin@${domain}`, password: PASSWORD })).body;
  const routes: [string, string, object?][] = [
    ['GET', 'item-types'], ['GET', 'activity'], ['GET', 'records'], ['POST', 'records', input],
    ['GET', `records/${randomUUID()}`], ['PATCH', `records/${randomUUID()}`, input],
    ['PATCH', `records/${randomUUID()}/status`, { isActive: false }],
    ['POST', `records/${randomUUID()}/send-reminder`],
    ['POST', `records/${randomUUID()}/renew`, { expiryDate: '2099-12-31' }],
  ];
  for (const [method, path, body] of routes) {
    assert.equal((await call(method, path, undefined, body)).status, 401, `${method} ${path}`);
    assert.equal((await call(method, path, token, body)).status, 403, `${method} ${path}`);
  }
});

test('deleting a project deletes its own types, records and history', async () => {
  const { token, projectId } = await signup('deleted');
  const { id } = (await call('POST', 'records', token, { ...input, itemType: 'Custom' })).body;
  await call('PATCH', `records/${id}`, token, { ...input, itemType: 'Custom', expiryDate: '2028-01-01' });
  await db.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
  assert.equal((await db.query(`SELECT 1 FROM records WHERE id = $1`, [id])).rows.length, 0);
  assert.equal((await db.query(`SELECT 1 FROM expiry_history WHERE record_id = $1`, [id])).rows.length, 0);
  assert.equal((await db.query(`SELECT 1 FROM item_types WHERE project_id = $1`, [projectId])).rows.length, 0);
});

test('each record has its own recipients, which can be changed', async () => {
  const { token } = await signup('recipients');
  const recipients = [' Ravi@Example.com', 'asha@example.com', 'ravi@example.com'];
  const a = (await call('POST', 'records', token, { ...input, recipients })).body;
  const b = (await call('POST', 'records', token, { ...input, name: 'Other', recipients: ['other@example.com'] })).body;
  assert.deepEqual(a.recipients, ['asha@example.com', 'ravi@example.com']);
  const changed = await call('PATCH', `records/${a.id}`, token, { ...input, recipients: ['ravi@example.com', 'new@example.com'] });
  assert.deepEqual(changed.body.recipients, ['new@example.com', 'ravi@example.com']);
  assert.deepEqual((await call('GET', `records/${b.id}`, token)).body.recipients, ['other@example.com']);
});

test('each record has its own reminder days, which can be chosen after it is added', async () => {
  const { token, userId } = await signup('record-days');
  const add = async (change = {}) => (await call('POST', 'records', token, { ...input, ...change })).body;
  const days = async (id: string) => (await call('GET', `records/${id}`, token)).body.daysBefore;
  const own = await add({ daysBefore: [2, 45, 2] });
  const standard = await add({ name: 'Standard' });
  assert.deepEqual([own.daysBefore, standard.daysBefore], [[45, 2], [15, 7, 1]]);

  await call('PATCH', 'reminder-settings', token, { daysBefore: [30], remindAfterExpiry: false, reminderTime: '10:00' });
  assert.deepEqual([await days(own.id), await days(standard.id)], [[45, 2], [15, 7, 1]]);
  const draft = await call('POST', 'records', token, { ...input, name: 'Draft', daysBefore: undefined });
  assert.deepEqual([draft.status, draft.body.daysBefore], [201, []]);
  const finished = await call('PATCH', `records/${draft.body.id}`, token, { ...input, name: 'Draft', daysBefore: [7] });
  assert.deepEqual([finished.status, finished.body.daysBefore], [200, [7]]);
  assert.equal((await call('POST', 'records', token, { ...input, daysBefore: [] })).status, 400);

  const save = (change: object) => call('PATCH', `records/${own.id}`, token, { ...input, ...change });
  assert.deepEqual((await save({ daysBefore: [2, 5, 90] })).body.daysBefore, [90, 5, 2]);
  assert.deepEqual((await save({ name: 'Renamed', daysBefore: undefined })).body.daysBefore, [90, 5, 2]);
  assert.equal((await save({ daysBefore: [] })).status, 400);
  assert.deepEqual((await call('POST', `records/${own.id}/renew`, token, { expiryDate: '2099-12-31' })).body.daysBefore, [90, 5, 2]);
  assert.deepEqual(await days(standard.id), [15, 7, 1]);
  const { rows } = await db.query(`SELECT DISTINCT created_by FROM record_reminder_days WHERE record_id = $1`, [own.id]);
  assert.deepEqual(rows, [{ created_by: userId }]);
});

test('each record has its own reminder time and after-expiry reminders, starting with its project’s', async () => {
  const { token } = await signup('record-time');
  const add = async (change = {}) => (await call('POST', 'records', token, { ...input, ...change })).body;
  const pick = ({ reminderTime, remindAfterExpiry }: any) => [reminderTime, remindAfterExpiry];
  const first = await add();
  assert.deepEqual(pick(first), ['10:00', false]);
  await call('PATCH', 'reminder-settings', token, { remindAfterExpiry: true, reminderTime: '09:30' });
  const second = await add({ name: 'Second' });
  assert.deepEqual(pick(second), ['09:30', true]);
  assert.deepEqual(pick(await add({ name: 'Third', reminderTime: '00:00', remindAfterExpiry: false })), ['00:00', false]);

  const save = (change: object) => call('PATCH', `records/${first.id}`, token, { ...input, ...change });
  assert.deepEqual(pick((await save({ reminderTime: '18:45', remindAfterExpiry: true })).body), ['18:45', true]);
  assert.deepEqual(pick((await save({ name: 'Renamed' })).body), ['18:45', true]);
  assert.deepEqual(pick((await save({ remindAfterExpiry: false })).body), ['18:45', false]);
  assert.deepEqual(pick((await call('GET', `records/${second.id}`, token)).body), ['09:30', true]);
  assert.deepEqual(pick((await call('GET', 'reminder-settings', token)).body), ['09:30', true]);
  for (const change of [{ reminderTime: '23:01' }, { reminderTime: '' }, { reminderTime: null }, { remindAfterExpiry: null }, { remindAfterExpiry: 'yes' }]) {
    assert.equal((await save(change)).status, 400, JSON.stringify(change));
  }
});

test('a one-time reminder date can be set and cleared, and does not block other changes once it has passed', async () => {
  const { token } = await signup('one-time');
  const { id, ...added } = (await call('POST', 'records', token, { ...input, oneTimeReminderDate: '2099-02-10' })).body;
  assert.equal(added.oneTimeReminderDate, '2099-02-10');
  const save = (change: object) => call('PATCH', `records/${id}`, token, { ...input, ...change });
  assert.equal((await save({ oneTimeReminderDate: '' })).body.oneTimeReminderDate, null);
  await db.query(`UPDATE records SET one_time_reminder_date = '2020-01-01' WHERE id = $1`, [id]);
  assert.equal((await save({ oneTimeReminderDate: '2020-01-01', name: 'Renamed' })).status, 200);
  assert.equal((await save({ oneTimeReminderDate: '2020-01-02' })).status, 400);
});

test('a record can be made inactive and active again, only by its own project', async () => {
  const { token, userId } = await signup('status');
  const other = await signup('status-other');
  const { id } = (await call('POST', 'records', token, { ...input, expiryDate: '2098-01-01' })).body;
  await call('POST', 'records', token, { ...input, name: 'Later' });
  const setStatus = (isActive: unknown, as = token) => call('PATCH', `records/${id}/status`, as, { isActive });
  assert.equal((await setStatus(false, other.token)).status, 404);
  for (const bad of ['false', null, undefined]) assert.equal((await setStatus(bad)).status, 400);
  assert.equal((await call('GET', `records/${id}`, token)).body.isActive, true);

  const stopped = await setStatus(false);
  assert.deepEqual([stopped.status, stopped.body.isActive], [200, false]);
  const { rows } = await db.query(`SELECT updated_by FROM records WHERE id = $1`, [id]);
  assert.equal(rows[0].updated_by, userId);
  // Still listed, after the active ones, and editing does not make it active.
  const list = (await call('GET', 'records', token)).body;
  assert.deepEqual(list.map((r: { name: string; isActive: boolean }) => [r.name, r.isActive]), [['Later', true], ['example.com', false]]);
  assert.equal((await call('PATCH', `records/${id}`, token, input)).body.isActive, false);
  const send = await call('POST', `records/${id}/send-reminder`, token);
  assert.deepEqual([send.status, send.body.message], [400, 'This service is inactive. Make it active to send reminders.']);

  assert.equal((await setStatus(true)).body.isActive, true);
});

test('a one-time reminder missed while inactive is dropped, but a future one is kept', async () => {
  const { token } = await signup('status-one-time');
  const { id } = (await call('POST', 'records', token, { ...input, oneTimeReminderDate: '2099-02-10' })).body;
  const setStatus = (isActive: boolean) => call('PATCH', `records/${id}/status`, token, { isActive });
  await setStatus(false);
  assert.equal((await setStatus(true)).body.oneTimeReminderDate, '2099-02-10');
  await db.query(`UPDATE records SET one_time_reminder_date = '2020-01-01' WHERE id = $1`, [id]);
  assert.equal((await setStatus(true)).body.oneTimeReminderDate, '2020-01-01');
  await setStatus(false);
  assert.equal((await setStatus(true)).body.oneTimeReminderDate, null);
});

test('activity lists the latest changes and reminders of the project only, newest first', async () => {
  const { token } = await signup('activity');
  const other = await signup('activity-other');
  assert.deepEqual((await call('GET', 'activity', token)).body, []);
  const { id } = (await call('POST', 'records', token, input)).body;
  await call('PATCH', `records/${id}`, token, { ...input, expiryDate: '2098-03-31' });
  for (const [email, date, status, at] of [
    ['b@example.com', '2098-01-01', 'sent', '2098-01-01T10:00:00Z'],
    ['a@example.com', '2098-01-01', 'sent', '2098-01-01T10:00:01Z'],
    ['c@example.com', '2098-01-01', 'failed', '2098-01-01T10:00:02Z'],
    ['a@example.com', '2098-01-02', 'pending', '2098-01-02T10:00:00Z'],
  ]) {
    await db.query(
      `INSERT INTO reminder_logs (record_id, recipient_email, reminder_date, expiry_date, status, sent_at, updated_at)
       VALUES ($1, $2, $3, '2098-03-31', $4, $5, $6)`,
      [id, email, date, status, status === 'sent' ? at : null, at],
    );
  }
  await db.query(`UPDATE records SET last_manual_reminder_at = '2097-01-01T00:00:00Z' WHERE id = $1`, [id]);

  const { status, body } = await call('GET', 'activity', token);
  assert.equal(status, 200);
  const none = { newExpiryDate: null, recipients: null };
  assert.deepEqual(
    body.map(({ at: _at, recordId: _id, recordName: _name, ...rest }: Record<string, unknown>) => rest),
    [
      { ...none, type: 'reminder_failed', recipients: ['c@example.com'] },
      { ...none, type: 'reminder_sent', recipients: ['a@example.com', 'b@example.com'] },
      { ...none, type: 'reminder_sent' },
      { ...none, type: 'expiry_changed', newExpiryDate: '2098-03-31' },
      { ...none, type: 'added' },
    ],
  );
  assert.deepEqual([body[1].at, body[1].recordId, body[1].recordName], ['2098-01-01T10:00:01.000Z', id, input.name]);
  assert.deepEqual((await call('GET', 'activity', other.token)).body, []);

  for (let i = 0; i < 5; i++) await call('POST', 'records', token, { ...input, name: `Extra ${i}` });
  assert.equal((await call('GET', 'activity', token)).body.length, 8);
});

test('the optional details can be saved, kept and cleared', async () => {
  const { token } = await signup('details');
  const details = {
    provider: "Let's Encrypt", issueDate: '2098-01-01', responsibleEmail: 'asha@example.com', renewalCost: 1999.5,
    autoRenew: true, renewalUrl: 'https://example.com/renew?id=1',
  };
  const pick = (body: Record<string, unknown>) => Object.fromEntries(Object.keys(details).map((key) => [key, body[key]]));
  const added = await call('POST', 'records', token, { ...input, ...details, responsibleEmail: ' Asha@Example.com ' });
  assert.deepEqual([added.status, pick(added.body)], [201, details]);
  const save = (change: object) => call('PATCH', `records/${added.body.id}`, token, { ...input, ...change });

  // Details that a request leaves out stay as they are, but must still fit the rest.
  assert.deepEqual(pick((await save({ name: 'Renamed' })).body), details);
  assert.equal((await save({ expiryDate: '2097-01-01' })).status, 400);
  assert.equal((await save({ recipients: ['ravi@example.com'] })).body.responsibleEmail, null);
  const cleared = await save({ provider: '', issueDate: '', responsibleEmail: '', renewalCost: null, autoRenew: false, renewalUrl: '' });
  assert.deepEqual(pick(cleared.body), noDetails);
  assert.equal((await save({ renewalCost: 0 })).body.renewalCost, 0);
});

test('renewing moves the expiry date forward once and keeps what was paid', async () => {
  const { token, userId } = await signup('mark-renewed');
  const other = await signup('mark-renewed-other');
  const { id } = (await call('POST', 'records', token, {
    ...input, expiryDate: '2097-03-31', oneTimeReminderDate: '2097-02-10', issueDate: '2026-03-31',
  })).body;
  const renew = (change: object, as = token) =>
    call('POST', `records/${id}/renew`, as, { expiryDate: '2098-03-31', ...change });
  assert.equal((await renew({}, other.token)).status, 404);
  for (const bad of [
    { expiryDate: '2097-03-31' }, { expiryDate: '' }, { issueDate: '2098-04-01' }, { amountPaid: -1 }, { amountPaid: 'x' },
    { invoiceNumber: 'x'.repeat(51) },
  ]) assert.equal((await renew(bad)).status, 400, JSON.stringify(bad).slice(0, 60));

  const paid = { amountPaid: 2000, invoiceNumber: ' INV-1 ', issueDate: '2097-03-30' };
  const results = await Promise.all([renew(paid), renew(paid)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const { body } = await call('GET', `records/${id}`, token);
  assert.deepEqual([body.expiryDate, body.issueDate, body.oneTimeReminderDate], ['2098-03-31', '2097-03-30', null]);
  assert.equal(body.history.length, 1);
  const { id: _id, changedAt: _at, ...change } = body.history[0];
  assert.deepEqual(change, {
    previousExpiryDate: '2097-03-31', newExpiryDate: '2098-03-31', amountPaid: 2000, invoiceNumber: 'INV-1',
  });
  const { rows } = await db.query(`SELECT created_by FROM expiry_history WHERE record_id = $1`, [id]);
  assert.deepEqual(rows, [{ created_by: userId }]);

  const again = await renew({ expiryDate: '2099-03-31' });
  assert.equal(again.body.issueDate, '2097-03-30');
  assert.deepEqual([again.body.history[0].amountPaid, again.body.history[0].invoiceNumber], [null, null]);
});

/** A minimal SMTP server that refuses `refused` and keeps the messages it accepts. */
async function smtpServer(refused?: string) {
  const messages: { to: string[]; data: string }[] = [];
  const server = createServer((socket) => {
    let to: string[] = [];
    let data: string | null = null;
    let buffer = '';
    socket.write('220 test\r\n');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line !== '.') { data += `${line}\n`; continue; }
          messages.push({ to, data });
          [to, data] = [[], null];
        } else if (line === 'DATA') {
          data = '';
          socket.write('354 go\r\n');
          continue;
        } else if (line.startsWith('RCPT')) {
          const address = line.match(/<(.*)>/)![1];
          if (address === refused) { socket.write('550 no such user\r\n'); continue; }
          to.push(address);
        }
        socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { messages, server, url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test('a reminder can be sent on demand to the record\'s own recipients, once a minute', async () => {
  const { token } = await signup('send');
  const other = await signup('send-other');
  const recipients = ['asha@example.com', 'ravi@example.com'];
  const { id } = (await call('POST', 'records', token, { ...input, recipients })).body;
  const path = `records/${id}/send-reminder`;
  const smtp = await smtpServer('refused@example.com');
  try {
    delete process.env.SMTP_URL;
    const notSetUp = await call('POST', path, token);
    assert.deepEqual([notSetUp.status, notSetUp.body.message], [503, 'Email sending is not set up yet.']);

    process.env.SMTP_URL = smtp.url;
    process.env.MAIL_FROM = 'Renewal Radar <reminders@example.com>';
    assert.equal((await call('POST', path, other.token)).status, 404);
    assert.equal(smtp.messages.length, 0);

    // The earlier failure was not recorded as sent, so there is no wait before this one.
    const results = await Promise.all([call('POST', path, token), call('POST', path, token)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
    assert.ok(results.find((r) => r.status === 200)!.body.lastManualReminderAt);
    assert.equal(smtp.messages.length, 1);
    assert.deepEqual(smtp.messages[0].to, recipients);
    for (const text of ['Project send', 'example.com', '31 March 2099']) assert.ok(smtp.messages[0].data.includes(text), text);

    const partial = (await call('POST', 'records', token, { ...input, name: 'Partial', recipients: ['asha@example.com', 'refused@example.com'] })).body;
    const refused = await call('POST', `records/${partial.id}/send-reminder`, token);
    assert.equal(refused.status, 503);
    assert.ok(refused.body.message.includes('refused@example.com'));
    // The other person did receive it, so an immediate retry must not email them again.
    assert.ok((await call('GET', `records/${partial.id}`, token)).body.lastManualReminderAt);
    assert.equal((await call('POST', `records/${partial.id}/send-reminder`, token)).status, 429);
    assert.equal(smtp.messages.length, 2);

    const allRefused = (await call('POST', 'records', token, { ...input, name: 'Refused', recipients: ['refused@example.com'] })).body;
    assert.equal((await call('POST', `records/${allRefused.id}/send-reminder`, token)).status, 503);
    assert.equal((await call('GET', `records/${allRefused.id}`, token)).body.lastManualReminderAt, null);

    // Added before recipients existed.
    await db.query(`DELETE FROM record_recipients WHERE record_id = $1`, [partial.id]);
    assert.equal((await call('POST', `records/${partial.id}/send-reminder`, token)).status, 400);
  } finally {
    smtp.server.close();
  }
});

test('a project starts with default reminder days and can change only its own', async () => {
  const a = await signup('days-a');
  const b = await signup('days-b');
  const defaults = { daysBefore: [15, 7, 1], remindAfterExpiry: false, reminderTime: '10:00' };
  assert.deepEqual((await call('GET', 'reminder-settings', a.token)).body, defaults);
  const saved = await call('PATCH', 'reminder-settings', a.token, { daysBefore: [3, 30, 3], remindAfterExpiry: true, reminderTime: '09:30' });
  assert.deepEqual([saved.status, saved.body], [200, { daysBefore: [30, 3], remindAfterExpiry: true, reminderTime: '09:30' }]);
  assert.deepEqual((await call('GET', 'reminder-settings', b.token)).body, defaults);
  for (const daysBefore of [[], [0], [366], [1.5], [null], 'x', null]) {
    const { status } = await call('PATCH', 'reminder-settings', a.token, { daysBefore, remindAfterExpiry: false, reminderTime: '10:00' });
    assert.equal(status, 400, JSON.stringify(daysBefore));
  }
  for (const [reminderTime, expected] of [
    ['00:00', 200], ['23:00', 200], ['23:01', 400], ['24:00', 400], ['9:30', 400], ['', 400], [null, 400], [undefined, 400],
  ] as const) {
    const { status, body } = await call('PATCH', 'reminder-settings', a.token, { daysBefore: [1], remindAfterExpiry: false, reminderTime });
    assert.equal(status, expected, String(reminderTime));
    if (status === 200) assert.equal(body.reminderTime, reminderTime);
  }
  assert.equal((await call('GET', 'reminder-settings')).status, 401);
});
