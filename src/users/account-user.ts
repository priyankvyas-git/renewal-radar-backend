import type { Prisma } from '../generated/prisma/client';

export type UserRole = 'project_user' | 'superadmin';

/** What to load for a logged-in user. Leaves out the password hash. */
export const accountUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  project: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

export type AccountUser = Prisma.UserGetPayload<{ select: typeof accountUserSelect }>;
