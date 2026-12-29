import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { AccountUser } from '../users/account-user';
import { AuthService } from './auth.service';

export interface AuthenticatedRequest extends Request {
  user: AccountUser;
  sessionToken: string;
}

/** Requires a valid `Authorization: Bearer <token>` header and attaches the user to the request. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    const user = scheme === 'Bearer' && token ? await this.auth.findUserByToken(token) : null;
    if (!user) throw new UnauthorizedException('Please log in.');
    request.user = user;
    request.sessionToken = token;
    return true;
  }
}
