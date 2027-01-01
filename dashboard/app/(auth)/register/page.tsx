import { RegisterForm } from "@/components/auth/RegisterForm";
import { PlainLink, PlainTitle } from "@/components/shell/PlainPage";
import { redirectIfAuthenticated } from "@/lib/dashboard-session";

export default async function RegisterPage() {
  await redirectIfAuthenticated();

  return (
    <>
      <PlainTitle title="Create your account">
        Free to start. No credit card required.
      </PlainTitle>
      <RegisterForm />
      <PlainLink
        question="Already have an account?"
        href="/login"
        label="Sign in"
      />
    </>
  );
}
