import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';

/** In any language. The web app checks the same rules. */
export const HAS_LETTER = /\p{L}/u;
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

/** Trims text and turns each run of spaces inside it into one, so that names which look the same are the same. */
export const tidySpaces = (text: string) => text.trim().replace(/\s+/g, ' ');

const isName = (label: string, max: number, pattern: RegExp, needs: string) =>
  applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? tidySpaces(value) : value)),
    IsString(),
    Length(2, max, { message: `${label} must be between 2 and ${max} characters.` }),
    Matches(pattern, { message: `${label} must contain at least one ${needs}.` }),
  );

/** The name of a person. */
export const IsPersonName = () => isName('Name', 80, HAS_LETTER, 'letter');

/** The name of a thing, such as a project, which can be a number. */
export const IsItemName = (label: string, max: number) => isName(label, max, HAS_LETTER_OR_NUMBER, 'letter or number');
