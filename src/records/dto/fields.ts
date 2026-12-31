import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNumber, Max, Min, ValidateBy } from 'class-validator';

/** A real calendar date from 2000 to 2099, which catches typing mistakes such as the year 0226. */
function isCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // An impossible date such as 30 February is either invalid or rolls over to another day.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const IsCalendarDate = (message: string) =>
  ValidateBy({ name: 'isCalendarDate', validator: { validate: isCalendarDate, defaultMessage: () => message } });

/** Trims text, and turns empty text into null, which clears an optional field. */
export const EmptyToNull = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value));

/** An amount in rupees that fits the database's numeric(12, 2). */
export function IsRupees(label: string) {
  const message = `${label} must be an amount of 0 or more, such as 2000 or 1999.50.`;
  return applyDecorators(
    IsNumber({ maxDecimalPlaces: 2 }, { message }),
    Min(0, { message }),
    Max(9_999_999_999, { message: `${label} is too large.` }),
  );
}
