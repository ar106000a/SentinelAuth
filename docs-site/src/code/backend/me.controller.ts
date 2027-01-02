import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import type { Session } from "@sentinelauth/node";
import { AuthGuard } from "./auth.guard.js";

@Controller("me")
@UseGuards(AuthGuard)
export class MeController {
  @Get()
  me(@Req() request: { auth: Session }) {
    return { id: request.auth.user.id, email: request.auth.user.email };
  }
}
