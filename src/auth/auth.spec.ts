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

const PASSWORD = 'Correct horse battery 1!';
const domain = `${randomUUID()}.example.com`;
let app: INestApplication;
let db: Pool;
let baseUrl: string;

async function call(method: string, path: string, body?: object, token?: string) {
  const response = await fetch(`${baseUrl}/api/auth/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const signup = (user: string, overrides: object = {}) =>
  call('POST', 'signup', { projectName: `Project ${user}`, name: user, email: `${user}@${domain}`, password: PASSWORD, ...overrides });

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
  await db?.end();
  await app?.close();
});

test('signup creates a usable account with its own project', async () => {
  const { status, body } = await signup('alice');
  assert.equal(status, 201);
  assert.equal(body.user.role, 'project_user');
  assert.equal(body.user.project.name, 'Project alice');
  assert.ok(!JSON.stringify(body).includes('scrypt'));

  const me = await call('GET', 'me', undefined, body.token);
  assert.equal(me.status, 200);
  assert.deepEqual(me.body, body.user);
});

test('passwords and session tokens are not stored in plain text', async () => {
  const { body } = await signup('stored');
  const { rows: [row] } = await db.query(
    `SELECT u.password_hash, s.token_hash FROM users u JOIN sessions s ON s.user_id = u.id WHERE u.id = $1`,
    [body.user.id],
  );
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes(PASSWORD));
  assert.notEqual(row.token_hash, body.token);
});

test('a duplicate email is refused, ignoring case, and leaves no orphan project', async () => {
  await signup('dup');
  const projectName = `Orphan ${randomUUID()}`;
  const second = await signup('dup', { email: `DUP@${domain}`, projectName });
  assert.equal(second.status, 409);
  assert.equal((await db.query(`SELECT 1 FROM projects WHERE name = $1`, [projectName])).rows.length, 0);
});

test('invalid signup input is refused, and a role cannot be chosen', async () => {
  for (const password of ['Sh0rt!', 'no uppercase 1!', 'NO LOWERCASE 1!', 'No number!', 'No special 1', `Aa1!${'x'.repeat(61)}`]) {
    assert.equal((await signup('weak', { password })).status, 400, password);
  }
  for (const change of [{ name: '12345' }, { name: '@@@' }, { projectName: '---' }]) {
    assert.equal((await signup('symbols', change)).status, 400, JSON.stringify(change));
  }
  const tidy = await signup('tidy', { name: ' नेहा   Parmar ', projectName: ` 365   ${domain} ` });
  assert.deepEqual([tidy.status, tidy.body.user.name, tidy.body.user.project.name], [201, 'नेहा Parmar', `365 ${domain}`]);
  for (const change of [{ projectName: 'x'.repeat(81) }, { name: 'x'.repeat(81) }, { email: `${'x'.repeat(60)}@${domain}` }]) {
    assert.equal((await signup('long', change)).status, 400, JSON.stringify(change));
  }
  assert.equal((await signup('mail', { email: 'not-an-email' })).status, 400);
  assert.equal((await signup('blank', { projectName: '   ' })).status, 400);
  assert.equal((await signup('sneaky', { role: 'superadmin' })).body.user.role, 'project_user');
});

test('login accepts the right password and gives the same error for every wrong one', async () => {
  await signup('bob');
  const ok = await call('POST', 'login', { email: ` Bob@${domain} `, password: PASSWORD });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.project.name, 'Project bob');

  const wrong = await call('POST', 'login', { email: `bob@${domain}`, password: 'wrong password' });
  const unknown = await call('POST', 'login', { email: `nobody@${domain}`, password: 'wrong password' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong, unknown);
});

test('logout ends only that session', async () => {
  const first = (await signup('carol')).body.token;
  const second = (await call('POST', 'login', { email: `carol@${domain}`, password: PASSWORD })).body.token;
  assert.equal((await call('POST', 'logout', undefined, first)).status, 204);
  assert.equal((await call('GET', 'me', undefined, first)).status, 401);
  assert.equal((await call('GET', 'me', undefined, second)).status, 200);
});

test('missing, invalid and expired sessions are refused', async () => {
  assert.equal((await call('GET', 'me')).status, 401);
  assert.equal((await call('GET', 'me', undefined, 'made-up')).status, 401);
  const { body } = await signup('expired');
  await db.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [body.user.id]);
  assert.equal((await call('GET', 'me', undefined, body.token)).status, 401);
});

test('repeated login attempts on one email are blocked, even when sent in parallel', async () => {
  const attempt = () => call('POST', 'login', { email: `target@${domain}`, password: 'guess' });
  const statuses = (await Promise.all(Array.from({ length: 12 }, attempt))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 401).length, 10);
  assert.equal(statuses.filter((s) => s === 429).length, 2);
});

test('changing the password needs the current one, and ends only the other sessions', async () => {
  const email = `change@${domain}`;
  const newPassword = 'A different password 2#';
  const current = (await signup('change')).body.token;
  const other = (await call('POST', 'login', { email, password: PASSWORD })).body.token;
  const change = (body: object, token?: string) => call('POST', 'change-password', body, token);

  assert.equal((await change({ currentPassword: PASSWORD, newPassword })).status, 401);
  assert.equal((await change({ currentPassword: 'wrong password', newPassword }, current)).status, 400);
  assert.equal((await change({ currentPassword: PASSWORD, newPassword: 'short' }, current)).status, 400);
  assert.equal((await change({ currentPassword: PASSWORD, newPassword: 'a weak password' }, current)).status, 400);
  const same = await change({ currentPassword: PASSWORD, newPassword: PASSWORD }, current);
  assert.equal(same.status, 400);
  assert.ok(JSON.stringify(same.body).includes('must be different'));
  assert.equal((await call('GET', 'me', undefined, other)).status, 200);

  const changed = await change({ currentPassword: PASSWORD, newPassword }, current);
  assert.equal(changed.status, 200);
  assert.equal(changed.body.email, email);
  assert.equal((await call('GET', 'me', undefined, current)).status, 200);
  assert.equal((await call('GET', 'me', undefined, other)).status, 401);
  assert.equal((await call('POST', 'login', { email, password: PASSWORD })).status, 401);
  assert.equal((await call('POST', 'login', { email, password: newPassword })).status, 200);
});

test('guessing the current password is blocked without blocking logins', async () => {
  const { token } = (await signup('guess')).body;
  const guess = () => call('POST', 'change-password', { currentPassword: 'guess', newPassword: PASSWORD }, token);
  const statuses = (await Promise.all(Array.from({ length: 12 }, guess))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 400).length, 10);
  assert.equal(statuses.filter((s) => s === 429).length, 2);
  assert.equal((await call('POST', 'login', { email: `guess@${domain}`, password: PASSWORD })).status, 200);
});
