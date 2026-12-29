import { sentinelProxy } from "@sentinelauth/nextjs";

// Keeps people signed in. On Next.js 15 this file is middleware.ts, and the
// function is called middleware.
export const proxy = sentinelProxy();

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico).*)"],
};
