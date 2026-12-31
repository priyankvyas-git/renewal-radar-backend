import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';

// Runs against a real PostgreSQL database. Accounts created here are removed afterwards.
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to an empty test database before running the tests.');
process.env.DATABASE_URL = databaseUrl;

const PASSWORD = 'correct horse battery';
const domain = `${randomUUID()}.example.com`;
let app: INestApplication;
let db: Pool;
let baseUrl: string;
let admin: { token: string; id: string };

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
  const { hashPassword } = await import('../auth/password');
  app = await NestFactory.create(AppModule, { logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
  db = new Pool({ connectionString: databaseUrl });
  await db.query(`INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', $1, $2, 'superadmin')`, [
    `admin@${domain}`, await hashPassword(PASSWORD),
  ]);
  const { body } = await call('POST', 'auth/login', undefined, { email: `admin@${domain}`, password: PASSWORD });
  admin = { token: body.token, id: body.user.id };
});

after(async () => {
  await db?.query(`DELETE FROM projects WHERE id IN (SELECT project_id FROM users WHERE email LIKE $1)`, [`%@${domain}`]);
  await db?.query(`DELETE FROM users WHERE email LIKE $1`, [`%@${domain}`]);
  await db?.end();
  await app?.close();
});

test('the superadmin sees every project with its accounts, and no password hashes', async () => {
  const a = await signup('list-a');
  const b = await signup('list-b');
  const { status, body } = await call('GET', 'projects', admin.token);
  assert.equal(status, 200);
  const ids = body.map((p: { id: string }) => p.id);
  assert.ok(ids.indexOf(b.projectId) >= 0 && ids.indexOf(b.projectId) < ids.indexOf(a.projectId), 'newest first');
  const found = body.find((p: { id: string }) => p.id === a.projectId);
  assert.deepEqual(found.users, [{ id: a.userId, name: 'list-a', email: `list-a@${domain}` }]);
  assert.ok(!JSON.stringify(body).includes('scrypt'));
});

test('project users and visitors are refused on every route, even for their own project', async () => {
  const { token, projectId, userId } = await signup('outsider');
  const routes: [string, string, object?][] = [
    ['GET', 'projects'],
    ['GET', 'projects/overview'],
    ['POST', 'projects', { projectName: 'Hijacked', name: 'Hijacked', email: `hijacked@${domain}`, password: PASSWORD }],
    ['GET', `projects/${projectId}`],
    ['PATCH', `projects/${projectId}`, { name: 'Hijacked' }],
    ['PATCH', `projects/${projectId}/reminder-settings`, { daysBefore: [2], remindAfterExpiry: true, reminderTime: '09:30' }],
    ['PATCH', `projects/${projectId}/users/${userId}`, { name: 'Hijacked', email: `hijacked@${domain}` }],
  ];
  for (const [method, path, body] of routes) {
    assert.equal((await call(method, path, token, body)).status, 403, `${method} ${path}`);
    assert.equal((await call(method, path, undefined, body)).status, 401, `${method} ${path}`);
  }
  assert.equal((await call('GET', `projects/${projectId}`, admin.token)).body.name, 'Project outsider');
});

test('the overview adds up every project, and lists what expires soonest and what happened last', async () => {
  const overview = async () => (await call('GET', 'projects/overview', admin.token)).body;
  const before = await overview();
  const a = await signup('overview-a');
  const b = await signup('overview-b');
  const today = Date.now() + 5.5 * 60 * 60 * 1000;
  const day = (days: number) => new Date(today + days * 86_400_000).toISOString().slice(0, 10);
  const add = async (token: string, name: string, expiryDate: string) =>
    (await call('POST', 'records', token, { name, itemType: 'Domain', expiryDate, recipients: ['asha@example.com'] })).body.id;
  const oldest = await add(a.token, 'Oldest', '2000-01-01');
  await add(b.token, 'Next', '2000-01-02');
  for (const days of [0, 30, 31]) await add(b.token, `In ${days}`, day(days));
  const inactive = await add(b.token, 'Inactive', '2000-01-01');
  await call('PATCH', `records/${inactive}/status`, b.token, { isActive: false });
  for (const [email, at] of [['new@example.com', '2098-01-01T00:00:00Z'], ['old@example.com', '2001-01-01T00:00:00Z']]) {
    await db.query(
      `INSERT INTO reminder_logs (record_id, recipient_email, reminder_date, expiry_date, status, updated_at)
       VALUES ($1, $2, $3::timestamptz::date, '2000-01-01', 'failed', $3::timestamptz)`, [oldest, email, at],
    );
  }

  const [year, month] = day(0).split('-').map(Number);
  const firstOf = (offset: number) => new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10);
  await add(b.token, 'Last month shown', firstOf(5));
  await add(b.token, 'Not shown', firstOf(6));

  const body = await overview();
  const months = (view: typeof body) => new Map<string, number>(view.expiryMonths.map((m: { month: string; count: number }) => [m.month, m.count]));
  const addedIn = (key: string) => (months(body).get(key) ?? 0) - (months(before).get(key) ?? 0);
  assert.equal([...months(body).keys()].reduce((sum, key) => sum + addedIn(key), 0), 4);
  assert.equal(addedIn(firstOf(5).slice(0, 7)), 1);
  assert.equal(months(body).has(firstOf(6).slice(0, 7)), false);
  const added = (key: string) => body[key] - before[key];
  assert.deepEqual(
    ['projects', 'users', 'records', 'expired', 'expiringSoon', 'failedReminders'].map(added), [2, 2, 8, 2, 2, 1],
  );
  assert.deepEqual(body.attention.slice(0, 2), [
    { id: oldest, name: 'Oldest', itemType: 'Domain', expiryDate: '2000-01-01', projectId: a.projectId, projectName: 'Project overview-a' },
    { ...body.attention[1], name: 'Next', projectName: 'Project overview-b' },
  ]);
  assert.ok(body.attention.length <= 6);
  assert.deepEqual(body.activity[0], {
    type: 'reminder_failed', recordId: oldest, recordName: 'Oldest', at: '2098-01-01T00:00:00.000Z',
    newExpiryDate: null, recipients: ['new@example.com'], projectId: a.projectId, projectName: 'Project overview-a',
  });
  assert.equal(body.activity[1].projectName, 'Project overview-b');
});

test('the superadmin can create a project whose account can log in', async () => {
  const input = { projectName: ' Created ', name: 'Owner', email: `Owner@${domain}`, password: PASSWORD };
  const { status, body } = await call('POST', 'projects', admin.token, input);
  assert.equal(status, 201);
  assert.equal(body.name, 'Created');
  assert.equal(body.users[0].email, `owner@${domain}`);
  assert.equal(body.token, undefined);
  assert.equal((await db.query(`SELECT 1 FROM sessions WHERE user_id = $1`, [body.users[0].id])).rows.length, 0);

  const login = await call('POST', 'auth/login', undefined, { email: input.email, password: PASSWORD });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'project_user');
  assert.equal(login.body.user.project.id, body.id);
});

test('creating a project with a used email or invalid input is refused and leaves nothing behind', async () => {
  await signup('used');
  const projectName = `Orphan ${randomUUID()}`;
  const input = { projectName, name: 'Owner', email: `used@${domain}`, password: PASSWORD };
  assert.equal((await call('POST', 'projects', admin.token, input)).status, 409);
  const short = { ...input, email: `short@${domain}`, password: 'short' };
  assert.equal((await call('POST', 'projects', admin.token, short)).status, 400);
  assert.equal((await db.query(`SELECT 1 FROM projects WHERE name = $1`, [projectName])).rows.length, 0);
});

test('the superadmin can rename a project', async () => {
  const { token, projectId } = await signup('rename');
  const { status, body } = await call('PATCH', `projects/${projectId}`, admin.token, { name: '  New name  ' });
  assert.equal(status, 200);
  assert.equal(body.name, 'New name');
  assert.equal((await call('GET', 'auth/me', token)).body.project.name, 'New name');
  assert.equal((await call('PATCH', `projects/${projectId}`, admin.token, { name: ' ' })).status, 400);
  assert.equal((await call('PATCH', `projects/${projectId}`, admin.token, {})).status, 400);
});

test('the superadmin can change an account, which then logs in with the new email', async () => {
  const { projectId, userId } = await signup('person');
  const path = `projects/${projectId}/users/${userId}`;
  const { status, body } = await call('PATCH', path, admin.token, { name: 'Renamed', email: `Moved@${domain}` });
  assert.equal(status, 200);
  assert.deepEqual(body.users, [{ id: userId, name: 'Renamed', email: `moved@${domain}` }]);
  const login = (email: string) => call('POST', 'auth/login', undefined, { email, password: PASSWORD });
  assert.equal((await login(`moved@${domain}`)).status, 200);
  assert.equal((await login(`person@${domain}`)).status, 401);
  assert.equal((await call('PATCH', path, admin.token, { name: 'Renamed', email: 'nope' })).status, 400);
});

test("the superadmin can change one project's reminder settings", async () => {
  const a = await signup('reminders-a');
  const b = await signup('reminders-b');
  const path = `projects/${a.projectId}/reminder-settings`;
  const defaults = { daysBefore: [15, 7, 1], remindAfterExpiry: false, reminderTime: '10:00' };
  const changed = { daysBefore: [30, 3], remindAfterExpiry: true, reminderTime: '09:30' };
  assert.deepEqual((await call('GET', `projects/${a.projectId}`, admin.token)).body.reminderSettings, defaults);

  const { status, body } = await call('PATCH', path, admin.token, { daysBefore: [3, 30, 3], remindAfterExpiry: true, reminderTime: '09:30' });
  assert.equal(status, 200);
  assert.deepEqual(body.reminderSettings, changed);
  assert.deepEqual((await call('GET', 'reminder-settings', a.token)).body, changed);
  assert.deepEqual((await call('GET', 'reminder-settings', b.token)).body, defaults);

  assert.equal((await call('PATCH', path, admin.token, { ...changed, daysBefore: [] })).status, 400);
  assert.equal((await call('PATCH', `projects/${randomUUID()}/reminder-settings`, admin.token, changed)).status, 404);
});

test('an email already in use is refused', async () => {
  await signup('taken');
  const { projectId, userId } = await signup('wants');
  const result = await call('PATCH', `projects/${projectId}/users/${userId}`, admin.token, {
    name: 'wants', email: `TAKEN@${domain}`,
  });
  assert.equal(result.status, 409);
});

test('unknown projects, and accounts outside the project, are not found', async () => {
  const a = await signup('scope-a');
  const b = await signup('scope-b');
  const change = { name: 'Changed', email: `changed@${domain}` };
  assert.equal((await call('GET', `projects/${randomUUID()}`, admin.token)).status, 404);
  assert.equal((await call('GET', 'projects/not-a-uuid', admin.token)).status, 404);
  assert.equal((await call('PATCH', `projects/${randomUUID()}`, admin.token, { name: 'Changed' })).status, 404);
  assert.equal((await call('PATCH', `projects/${a.projectId}/users/${b.userId}`, admin.token, change)).status, 404);
  assert.equal((await call('PATCH', `projects/${a.projectId}/users/${admin.id}`, admin.token, change)).status, 404);
});
