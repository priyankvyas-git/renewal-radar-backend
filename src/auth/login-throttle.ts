import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Slows password guessing against one account.
 * Kept in memory, so counts reset on restart and are not shared between API instances.
 */
@Injectable()
export class LoginThrottle {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  /** Counts an attempt before the password is checked, so parallel guesses are counted too. */
  registerAttempt(key: string): void {
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (entry && entry.resetAt > now) {
      if (entry.count >= MAX_ATTEMPTS) {
        throw new HttpException(
          'Too many attempts. Please wait 15 minutes and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      entry.count += 1;
      return;
    }
    if (this.attempts.size >= 10_000) this.removeExpired(now);
    this.attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  private removeExpired(now: number): void {
    for (const [key, entry] of this.attempts) {
      if (entry.resetAt <= now) this.attempts.delete(key);
    }
  }
}
