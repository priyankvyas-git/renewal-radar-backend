import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Slows password guessing against one email address.
 * Kept in memory, so counts reset on restart and are not shared between API instances.
 */
@Injectable()
export class LoginThrottle {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  /** Counts an attempt before the password is checked, so parallel guesses are counted too. */
  registerAttempt(email: string): void {
    const now = Date.now();
    const entry = this.attempts.get(email);
    if (entry && entry.resetAt > now) {
      if (entry.count >= MAX_ATTEMPTS) {
        throw new HttpException(
          'Too many login attempts. Please wait 15 minutes and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      entry.count += 1;
      return;
    }
    if (this.attempts.size >= 10_000) this.removeExpired(now);
    this.attempts.set(email, { count: 1, resetAt: now + WINDOW_MS });
  }

  reset(email: string): void {
    this.attempts.delete(email);
  }

  private removeExpired(now: number): void {
    for (const [email, entry] of this.attempts) {
      if (entry.resetAt <= now) this.attempts.delete(email);
    }
  }
}
