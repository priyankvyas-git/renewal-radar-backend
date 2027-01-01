import 'reflect-metadata';
import { INestApplicationContext, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { DatabaseModule } from '../database/database.module';
import { MailModule } from '../mail/mail.module';
import { MailService } from '../mail/mail.service';
import { ReminderSender } from './reminder-sender';

// Runs against a real PostgreSQL database, with a fake mail service. Projects created here are removed afterwards.
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to an empty test database before running the tests.');
process.env.DATABASE_URL = databaseUrl;

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule, MailModule],
  providers: [ReminderSender],
})
class TestModule {}

const projects: string[] = [];
let app: INestApplicationContext;
let sender: ReminderSender;
let db: Pool;
let sent: { to: string; subject: string }[] = [];
/** The text of the latest email to each address. */
const texts = new Map<string, string>();
let failFor = '';

/** A moment in India time. */
const at = (time: string) => new Date(`${time}+05:30`);
const sentTo = (email: string) => sent.filter((mail) => mail.to === email);

async function addService(
  { expiry, oneTime = null, afterExpiry = false, people = 1, time = '10:00', days = [15, 7, 1] }:
  { expiry: string; oneTime?: string | null; afterExpiry?: boolean; people?: number; time?: string; days?: number[] },
) {
  const { rows: [project] } = await db.query(
    `INSERT INTO projects (name, remind_after_expiry, reminder_time) VALUES ('Reminder test', $1, '00:01') RETURNING id`, [!afterExpiry],
  );
  projects.push(project.id);
  // The project's own settings are only for new records, so none of them may affect when a reminder is sent.
  await db.query(`INSERT INTO reminder_days (project_id, days_before) VALUES ($1, 4)`, [project.id]);
  const { rows: [record] } = await db.query(
    `INSERT INTO records (project_id, item_type_id, name, expiry_date, one_time_reminder_date, remind_after_expiry, reminder_time)
     VALUES ($1, (SELECT id FROM item_types WHERE name = 'Domain' AND project_id IS NULL), 'acme.com', $2, $3, $4, $5) RETURNING id`,
    [project.id, expiry, oneTime, afterExpiry, time],
  );
  await db.query(`INSERT INTO record_reminder_days (record_id, days_before) SELECT $1, unnest($2::int[])`, [record.id, days]);
  const emails = Array.from({ length: people }, (_, i) => `p${i}-${randomUUID()}@example.com`);
  for (const email of emails) await db.query(`INSERT INTO record_recipients (record_id, email) VALUES ($1, $2)`, [record.id, email]);
  return { id: record.id as string, email: emails[0], emails };
}

const oneTimeDate = async (id: string) =>
  (await db.query(`SELECT one_time_reminder_date::text AS d FROM records WHERE id = $1`, [id])).rows[0].d;

before(async () => {
  app = await NestFactory.createApplicationContext(TestModule, { logger: ['error'] });
  sender = app.get(ReminderSender);
  app.get(MailService).send = async ([to], subject, text) => {
    if (to === failFor) throw new Error('Mailbox unavailable');
    sent.push({ to, subject });
    texts.set(to, text);
  };
  db = new Pool({ connectionString: databaseUrl });
});

after(async () => {
  await db?.query(`DELETE FROM projects WHERE id = ANY($1)`, [projects]);
  await db?.end();
  await app?.close();
});

test('reminders wait until the service’s time in India, then go out once to each person', async () => {
  const { emails } = await addService({ expiry: '2041-03-16', people: 2 });
  await sender.sendDue(at('2041-03-01T09:59:59'));
  assert.equal(sent.length, 0);
  await sender.sendDue(at('2041-03-01T10:00:00'));
  await sender.sendDue(at('2041-03-01T10:01:00'));
  await sender.sendDue(at('2041-03-01T23:59:00'));
  for (const email of emails) {
    assert.deepEqual(sentTo(email), [{ to: email, subject: 'Reminder: acme.com expires on 16 March 2041' }]);
  }
});

test('each service gets its reminders at its own time, before and after expiry', async () => {
  const early = await addService({ expiry: '2049-03-16', time: '09:15', afterExpiry: true });
  const late = await addService({ expiry: '2049-03-16', time: '18:30', afterExpiry: true });
  const oneTime = await addService({ expiry: '2049-06-30', oneTime: '2049-03-15', time: '18:30' });
  const counts = () => [early, late, oneTime].map(({ email }) => sentTo(email).length);
  for (const date of ['2049-03-15', '2049-03-17']) {
    const extra = date === '2049-03-15' ? 0 : 1;
    sent = [];
    await sender.sendDue(at(`${date}T09:14:59`));
    assert.deepEqual(counts(), [0, 0, 0]);
    await sender.sendDue(at(`${date}T09:15:00`));
    assert.deepEqual(counts(), [1, 0, 0]);
    await sender.sendDue(at(`${date}T18:29:59`));
    assert.deepEqual(counts(), [1, 0, 0]);
    await sender.sendDue(at(`${date}T18:30:00`));
    assert.deepEqual(counts(), [1, 1, 1 - extra]);
  }
});

test('the expiry-day reminder goes out once at 00:00, whatever time the service has', async () => {
  const { email } = await addService({ expiry: '2050-03-16', time: '18:30' });
  await sender.sendDue(at('2050-03-15T23:59:59'));
  sent = [];
  await sender.sendDue(at('2050-03-16T00:00:00'));
  await sender.sendDue(at('2050-03-16T18:30:00'));
  assert.deepEqual(sentTo(email), [{ to: email, subject: 'Reminder: acme.com expires on 16 March 2050' }]);
});

test('only the service’s own days and the expiry day are used, unless reminders continue after expiry', async () => {
  const stops = await addService({ expiry: '2042-03-16' });
  const continues = await addService({ expiry: '2042-03-16', afterExpiry: true });
  const own = await addService({ expiry: '2042-03-16', days: [10, 2] });
  const daysSent = { stops: [] as string[], continues: [] as string[], own: [] as string[] };
  for (let day = 1; day <= 18; day++) {
    const date = `2042-03-${String(day).padStart(2, '0')}`;
    sent = [];
    await sender.sendDue(at(`${date}T10:00:00`));
    if (sentTo(stops.email).length) daysSent.stops.push(date.slice(8));
    if (sentTo(own.email).length) daysSent.own.push(date.slice(8));
    if (sentTo(continues.email).length) daysSent.continues.push(date.slice(8));
  }
  assert.deepEqual(daysSent, {
    stops: ['01', '09', '15', '16'], continues: ['01', '09', '15', '16', '17', '18'], own: ['06', '14', '16'],
  });
  assert.equal(sentTo(continues.email)[0].subject, 'Reminder: acme.com expired on 16 March 2042');
});

test('a one-time reminder is sent once and its date is cleared, also when the worker was off that day', async () => {
  const onDay = await addService({ expiry: '2043-06-30', oneTime: '2043-03-05' });
  const late = await addService({ expiry: '2043-06-30', oneTime: '2043-03-03' });
  const alsoRegular = await addService({ expiry: '2043-03-12', oneTime: '2043-03-05' });
  const future = await addService({ expiry: '2043-06-30', oneTime: '2043-03-20' });
  await sender.sendDue(at('2043-03-05T10:00:00'));
  await sender.sendDue(at('2043-03-06T09:00:00'));
  for (const service of [onDay, late, alsoRegular]) {
    assert.equal(sentTo(service.email).length, 1);
    assert.equal(await oneTimeDate(service.id), null);
  }
  assert.equal(sentTo(future.email).length, 0);
  assert.equal(await oneTimeDate(future.id), '2043-03-20');
});

test('a failed email is retried without repeating the ones that worked', async () => {
  const { id, emails: [works, fails] } = await addService({ expiry: '2044-06-30', oneTime: '2044-03-05', people: 2 });
  const log = async () => (await db.query(
    `SELECT status, attempts, error FROM reminder_logs WHERE record_id = $1 AND recipient_email = $2`, [id, fails],
  )).rows[0];
  failFor = fails;
  await sender.sendDue(at('2044-03-05T10:00:00'));
  await sender.sendDue(at('2044-03-05T10:05:00'));
  assert.deepEqual(await log(), { status: 'failed', attempts: 1, error: 'Mailbox unavailable' });
  assert.equal(await oneTimeDate(id), '2044-03-05');
  failFor = '';
  await sender.sendDue(at('2044-03-05T10:10:00'));
  assert.deepEqual(await log(), { status: 'sent', attempts: 2, error: null });
  assert.deepEqual([sentTo(works).length, sentTo(fails).length], [1, 1]);
  assert.equal(await oneTimeDate(id), null);
});

test('an address that keeps failing is given up on after five attempts', async () => {
  const { id, email } = await addService({ expiry: '2045-03-05' });
  failFor = email;
  for (let hour = 10; hour < 20; hour++) await sender.sendDue(at(`2045-03-05T${hour}:00:00`));
  failFor = '';
  const { rows } = await db.query(`SELECT status, attempts FROM reminder_logs WHERE record_id = $1`, [id]);
  assert.deepEqual(rows, [{ status: 'failed', attempts: 5 }]);
});

test('two workers at once send one email, and an email left unfinished by a crash is tried again', async () => {
  const { id, email } = await addService({ expiry: '2046-03-05' });
  await Promise.all([1, 2, 3].map(() => sender.sendDue(at('2046-03-05T10:00:00'))));
  assert.equal(sentTo(email).length, 1);
  await db.query(`UPDATE reminder_logs SET status = 'pending' WHERE record_id = $1`, [id]);
  await sender.sendDue(at('2046-03-05T10:09:00'));
  assert.equal(sentTo(email).length, 1);
  await sender.sendDue(at('2046-03-05T10:10:00'));
  assert.equal(sentTo(email).length, 2);
});

test('an inactive service sends nothing until it is active again', async () => {
  const { id, email } = await addService({ expiry: '2048-03-05', oneTime: '2048-03-04' });
  const setActive = (active: boolean) => db.query(`UPDATE records SET is_active = $2 WHERE id = $1`, [id, active]);
  await setActive(false);
  await sender.sendDue(at('2048-03-04T10:00:00'));
  await sender.sendDue(at('2048-03-05T10:00:00'));
  assert.equal(sentTo(email).length, 0);
  await db.query(`UPDATE records SET one_time_reminder_date = NULL WHERE id = $1`, [id]);
  await setActive(true);
  await sender.sendDue(at('2048-03-05T10:01:00'));
  assert.equal(sentTo(email).length, 1);
});

test('the email includes the provider, responsible person, renewal link and auto renewal, if they are set', async () => {
  const plain = await addService({ expiry: '2051-03-05' });
  const full = await addService({ expiry: '2051-03-05' });
  await db.query(
    `UPDATE records SET provider = 'GoDaddy', responsible_email = $2, renewal_url = 'https://example.com/renew', auto_renew = true
     WHERE id = $1`, [full.id, full.email],
  );
  await sender.sendDue(at('2051-03-05T00:00:00'));
  const details = ['Provider: GoDaddy', `Responsible person: ${full.email}`, 'Renew here: https://example.com/renew', 'Auto renewal is on.'];
  for (const text of details) assert.ok(texts.get(full.email)!.includes(text), text);
  for (const label of ['Provider', 'Responsible', 'Renew here', 'Auto renewal']) assert.ok(!texts.get(plain.email)!.includes(label), label);
});

test('a preview sends and records nothing, so the reminder still goes out later', async () => {
  const { id, email } = await addService({ expiry: '2047-06-30', oneTime: '2047-03-05' });
  await sender.previewDue(at('2047-03-05T10:00:00'));
  assert.equal(sentTo(email).length, 0);
  assert.equal(await oneTimeDate(id), '2047-03-05');
  await sender.sendDue(at('2047-03-05T10:01:00'));
  assert.equal(sentTo(email).length, 1);
});
