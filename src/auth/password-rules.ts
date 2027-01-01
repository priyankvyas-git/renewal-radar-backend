import { applyDecorators } from '@nestjs/common';
import { IsString, Length, ValidateBy } from 'class-validator';

const MIN_LENGTH = 8;
const MAX_LENGTH = 64;
/** The web app checks the same rules before sending a new password. */
const NEEDS_ONE_OF = [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9\s]/];

const isMixed = (value: unknown) => typeof value === 'string' && NEEDS_ONE_OF.every((characters) => characters.test(value));
const lengthMessage = (label: string) => `${label} must be between ${MIN_LENGTH} and ${MAX_LENGTH} characters.`;
const mixMessage = (label: string) =>
  `${label} must have an uppercase letter, a lowercase letter, a number and a special character such as @ or #.`;

/** What is wrong with a new password, or undefined. */
export function newPasswordError(password: string, label = 'Password'): string | undefined {
  if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) return lengthMessage(label);
  if (!isMixed(password)) return mixMessage(label);
}

/** For choosing a password. Entering an existing one must stay possible for those set before these rules. */
export const IsNewPassword = (label: string) =>
  applyDecorators(
    IsString(),
    Length(MIN_LENGTH, MAX_LENGTH, { message: lengthMessage(label) }),
    ValidateBy({ name: 'isMixed', validator: { validate: isMixed, defaultMessage: () => mixMessage(label) } }),
  );
