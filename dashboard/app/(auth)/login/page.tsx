import { LoginForm } from "@/components/auth/LoginForm";
import { redirectIfAuthenticated } from "@/lib/dashboard-session";

export default async function LoginPage() {
  await redirectIfAuthenticated();

  // With its title: signing in can need a second step, which has its own.
  return <LoginForm />;
}
