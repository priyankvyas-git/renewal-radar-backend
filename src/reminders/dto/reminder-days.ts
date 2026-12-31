import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Max, Min } from 'class-validator';

const DAYS_MESSAGE = 'Reminder days must be whole numbers from 1 to 365.';

/** From 1 to 10 different numbers of days before expiry. Repeats are dropped. */
export const IsReminderDays = () =>
  applyDecorators(
    Transform(({ value }) => (Array.isArray(value) ? [...new Set(value)] : value)),
    IsArray(),
    ArrayMinSize(1, { message: 'Enter at least one reminder day.' }),
    ArrayMaxSize(10, { message: 'Enter 10 reminder days or fewer.' }),
    IsInt({ each: true, message: DAYS_MESSAGE }),
    Min(1, { each: true, message: DAYS_MESSAGE }),
    Max(365, { each: true, message: DAYS_MESSAGE }),
  );
