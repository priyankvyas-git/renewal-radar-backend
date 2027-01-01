/** Prisma represents a time as that time on 1 January 1970. */
export const toTime = (time: string) => new Date(`1970-01-01T${time}:00Z`);

/** For example "09:30". */
export const fromTime = (time: Date) => time.toISOString().slice(11, 16);
