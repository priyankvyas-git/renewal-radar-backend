import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Every Prisma client must connect through this. The adapter sends and reads dates without their time
 * zone, so unless the connection is in UTC they are stored hours off, and sessions expire at the wrong time.
 */
export function createAdapter(connectionString: string): PrismaPg {
  return new PrismaPg({ connectionString, options: '-c TimeZone=UTC' });
}
