import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedRequest } from './auth.guard';

/** Allows only the superadmin. Use after AuthGuard, which attaches the user. */
@Injectable()
export class SuperadminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (user.role !== 'superadmin') throw new ForbiddenException('Only the superadmin can do this.');
    return true;
  }
}
