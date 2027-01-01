import { Matches } from 'class-validator';

/** An India time such as "09:30", no later than 23:00 so that a failed email can still be retried on the same day. */
export const IsReminderTime = () =>
  Matches(/^(([01]\d|2[0-2]):[0-5]\d|23:00)$/, { message: 'Choose a reminder time from 12:00 am to 11:00 pm.' });
