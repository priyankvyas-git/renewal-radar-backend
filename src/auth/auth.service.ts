import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { isUniqueViolation } from '../database/unique-violation';
import type { Prisma } from '../generated/prisma/client';
import { DEFAULT_REMINDER_DAYS } from '../reminders/default-reminder-days';
import { accountUserSelect, type AccountUser, type UserRole } from '../users/account-user';
import { LoginDto } from './dto/login.dto';
import { SignupDto } from './dto/signup.dto';
import { LoginThrottle } from './login-throttle';
import { hashPassword, verifyPassword } from './password';

const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export interface AccountView {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  project: { id: string; name: string } | null;
}

export interface AuthResult {
  token: string;
  expiresAt: string;
  user: AccountView;
}

export function toAccountView(user: AccountUser): AccountView {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role as UserRole,
    project: user.project && { id: user.project.id, name: user.project.name },
  };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService {
  /** Checked when the email is unknown, so both failures take equally long. */
  private readonly decoyHash = hashPassword(randomBytes(16).toString('hex'));

  constructor(
    private readonly prisma: PrismaService,
    private readonly throttle: LoginThrottle,
  ) {}

  /** Creates the project, its first user and a session together, or nothing at all. */
  signup(dto: SignupDto): Promise<AuthResult> {
    return this.createProjectAccount(dto, (tx, user) => this.createSession(tx, user));
  }

  /** Creates the project and its first user, then runs `finish` in the same transaction. */
  async createProjectAccount<T>(
    dto: SignupDto,
    finish: (tx: Prisma.TransactionClient, user: AccountUser) => Promise<T>,
  ): Promise<T> {
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: dto.name,
            email: dto.email,
            passwordHash,
            role: 'project_user',
            project: {
              create: {
                name: dto.projectName,
                reminderDays: { create: DEFAULT_REMINDER_DAYS.map((daysBefore) => ({ daysBefore })) },
              },
            },
          },
          select: accountUserSelect,
        });
        return finish(tx, user);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('An account with this email already exists.');
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    this.throttle.registerAttempt(dto.email);
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { ...accountUserSelect, passwordHash: true },
    });
    const passwordMatches = await verifyPassword(dto.password, user?.passwordHash ?? (await this.decoyHash));
    if (!user || !passwordMatches) {
      throw new UnauthorizedException('Incorrect email or password.');
    }
    this.throttle.reset(dto.email);
    await this.prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } });
    return this.createSession(this.prisma, user);
  }

  async logout(token: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  async findUserByToken(token: string): Promise<AccountUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
      select: { user: { select: accountUserSelect } },
    });
    return session?.user ?? null;
  }

  private async createSession(db: Prisma.TransactionClient, user: AccountUser): Promise<AuthResult> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
    await db.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt } });
    return { token, expiresAt: expiresAt.toISOString(), user: toAccountView(user) };
  }
}
