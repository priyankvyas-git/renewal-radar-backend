import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma does not read .env by itself. Variables that are already set take priority.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
  // Left over from TypeORM. Without this, Prisma would see it as drift and ask to reset the database.
  experimental: { externalTables: true },
  tables: { external: ['public.migrations'] },
});
