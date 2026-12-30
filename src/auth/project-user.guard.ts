import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AccountUser } from '../users/account-user';
import type { AuthenticatedRequest } from './auth.guard';

export interface ProjectUserRequest extends AuthenticatedRequest {
  user: AccountUser & { project: NonNullable<AccountUser['project']> };
}

/** Allows only users who belong to a project, which excludes the superadmin. Use after AuthGuard, which attaches the user. */
@Injectable()
export class ProjectUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!user.project) throw new ForbiddenException('Only a project account can do this.');
    return true;
  }
}
