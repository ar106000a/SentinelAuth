import { auth } from "@sentinelauth/nextjs";

export async function GET() {
  const session = await auth();
  if (!session)
    return Response.json({ error: "Not signed in" }, { status: 401 });
  return Response.json({ userId: session.user.id, email: session.user.email });
}
