import 'reflect-metadata';
import { isEmail } from 'class-validator';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from './auth/password';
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

  const name = (await ask('Name: ')).trim();
  const email = (await ask('Email: ')).trim().toLowerCase();
  hidden = true;
  const password = await ask('Password (at least 8 characters, not shown): ');
  hidden = false;
  terminal.close();
  process.stdout.write('\n');

  if (name.length < 2 || name.length > 120) throw new Error('Name must be between 2 and 120 characters.');
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  if (password.length < 8 || password.length > 128) throw new Error('Password must be between 8 and 128 characters.');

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
