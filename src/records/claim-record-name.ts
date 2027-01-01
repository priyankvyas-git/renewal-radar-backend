import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

/**
 * Refuses a name that another of the project's records of the same type has, ignoring case. Other types, such as a domain
 * and its SSL certificate, and other projects can share one. Call it in the transaction that saves the name, after finding
 * the type: the project stays locked until that ends, so two requests can't take the same name at once. `ownId` is the
 * record being changed.
 */
export async function claimRecordName(
  tx: Prisma.TransactionClient,
  projectId: string,
  itemTypeId: string,
  name: string,
  ownId?: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR NO KEY UPDATE`;
  const taken = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM records
    WHERE project_id = ${projectId}::uuid AND item_type_id = ${itemTypeId}::uuid AND lower(name) = lower(${name})
      AND id IS DISTINCT FROM ${ownId ?? null}::uuid
    LIMIT 1`;
  if (taken.length) throw new ConflictException('A service with this name and type already exists in this project.');
}
