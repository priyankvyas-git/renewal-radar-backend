import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

/** Any fixed number, as long as nothing else locks the same one. */
const PROJECT_NAMES_LOCK = 7_301_001;

/**
 * Refuses a name that another project has, ignoring case. Call it in the transaction that saves the name: the lock lasts
 * until that ends, so two requests can't take the same name at once. `ownId` is the project being renamed.
 */
export async function claimProjectName(tx: Prisma.TransactionClient, name: string, ownId?: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PROJECT_NAMES_LOCK}::bigint)`;
  const taken = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM projects WHERE lower(name) = lower(${name}) AND id IS DISTINCT FROM ${ownId ?? null}::uuid LIMIT 1`;
  if (taken.length) throw new ConflictException('A project with this name already exists.');
}
