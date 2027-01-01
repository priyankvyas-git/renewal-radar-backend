import 'reflect-metadata';
import { isEmail } from 'class-validator';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { HAS_LETTER, tidySpaces } from './auth/dto/name-rules';
import { hashPassword } from './auth/password';
import { newPasswordError } from './auth/password-rules';
import { createAdapter } from './database/create-adapter';
import { isUniqueViolation } from './database/unique-violation';
import { PrismaClient } from './generated/prisma/client';

/** Asks for the superadmin's details in the terminal, so the password never appears in shell history. */
async function createSuperadmin() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');

  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const lines = terminal[Symbol.asyncIterator]();
  const ask = async (question: string) => {
    process.stdout.write(question);
    return ((await lines.next()).value as string | undefined) ?? '';
  };

  const name = tidySpaces(await ask('Name: '));
  const email = (await ask('Email: ')).trim().toLowerCase();
  hidden = true;
  const password = await ask('Password (at least 8 characters, not shown): ');
  hidden = false;
  terminal.close();
  process.stdout.write('\n');

  if (name.length < 2 || name.length > 80) throw new Error('Name must be between 2 and 80 characters.');
  if (!HAS_LETTER.test(name)) throw new Error('Name must contain at least one letter.');
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  if (email.length > 100) throw new Error('Email must be 100 characters or fewer.');
  const passwordError = newPasswordError(password);
  if (passwordError) throw new Error(passwordError);

  const prisma = new PrismaClient({ adapter: createAdapter(url) });
  try {
    await prisma.user.create({
      data: { name, email, passwordHash: await hashPassword(password), role: 'superadmin' },
    });
    console.log(`Superadmin ${email} created. You can now log in.`);
  } catch (error) {
    if (isUniqueViolation(error)) throw new Error('An account with this email already exists.');
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

createSuperadmin().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
