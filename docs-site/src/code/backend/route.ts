import { sentinel } from "@/lib/sentinel";

export async function GET(request: Request) {
  const session = await sentinel.authenticate(request);
  if (!session) {
    return Response.json({ error: "Sign in first" }, { status: 401 });
  }
  return Response.json({ id: session.user.id, email: session.user.email });
}
