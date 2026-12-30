import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseModule } from './database/database.module';
import { MailModule } from './mail/mail.module';
import { SEND_HOUR } from './reminders/india-time';
import { ReminderSender } from './reminders/reminder-sender';

/** Checking often means that a restart, or a service added after the send hour, is picked up the same day. */
const CHECK_EVERY_MS = 60_000;

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule, MailModule],
  providers: [ReminderSender],
})
class WorkerModule {}

/** Sends the scheduled reminders. Runs on its own, separately from the API. */
async function runWorker() {
  const logger = new Logger('ReminderWorker');
  const app = await NestFactory.createApplicationContext(WorkerModule);
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());

  try {
    const config = app.get(ConfigService);
    const sender = app.get(ReminderSender);
    const canSend = Boolean(config.get('SMTP_URL') && config.get('MAIL_FROM'));
    if (!canSend) {
      const missing = 'SMTP_URL and MAIL_FROM are not set in .env';
      if (process.env.NODE_ENV === 'production') throw new Error(`${missing}, so no reminders can be sent.`);
      logger.warn(`${missing}. Preview only: reminders are printed here and NOT emailed.`);
    }
    logger.log(`Running. Reminders go out from ${SEND_HOUR}:00 India time.`);
    while (!stop.signal.aborted) {
      // For example, the database may be unavailable for a moment. The next check tries again.
      await (canSend ? sender.sendDue() : sender.previewDue()).catch((error) => logger.error('Could not check for reminders', error));
      await sleep(CHECK_EVERY_MS, undefined, { signal: stop.signal }).catch(() => {});
    }
  } finally {
    await app.close();
  }
}

runWorker().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
