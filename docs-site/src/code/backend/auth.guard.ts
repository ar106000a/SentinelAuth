import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { sentinel } from "./sentinel.js";

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    request.auth = await sentinel.authenticate(request);
    if (!request.auth) throw new UnauthorizedException("Sign in first");
    return true;
  }
}
