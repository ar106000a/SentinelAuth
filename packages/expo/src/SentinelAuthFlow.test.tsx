import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SentinelAuthFlow,
  SentinelAuthProvider,
  SignedIn,
  SignedOut,
  type SentinelAuthFlowProps,
} from "./index.js";
import { API_URL, KEY, Refusal, server, signedIn } from "./testing/phone.js";

const LOGIN = "/api/auth/login";
const REGISTER = "/api/auth/register";
const VERIFY = "/api/auth/verify-email";
const MFA = "/api/auth/mfa/verify";
const RESEND = "/api/auth/mfa/resend";
let api: ReturnType<typeof server>;

const open = async (props: SentinelAuthFlowProps = {}) => {
  render(
    <SentinelAuthProvider apiUrl={API_URL} publishableKey={KEY}>
      <SignedIn>
        <Text>the game</Text>
      </SignedIn>
      <SignedOut>
        <SentinelAuthFlow {...props} />
      </SignedOut>
    </SentinelAuthProvider>
  );
  await screen.findByLabelText("Email");
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const signIn = async () => {
  type("Email", " player@example.com ");
  type("Password", "password ");
  await press("Sign in");
};
const needsCode = (mfaMethod: string) => ({
  mfaRequired: true,
  mfaMethod,
  sessionChallenge: "challenge-1",
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  api = server({ [LOGIN]: signedIn() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("signing in", () => {
  it("sends the email without spaces around it, the password as typed", async () => {
    await open();
    await signIn();
    await screen.findByText("the game");
    expect(api.to(LOGIN)[0].body).toMatchObject({
      email: "player@example.com",
      password: "password ",
    });
  });

  it("shows what went wrong, keeps the email and can be tried again", async () => {
    api.answer(LOGIN, new Refusal(401, "INVALID_CREDENTIALS", "Wrong."));
    await open();
    await signIn();
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong.");

    api.answer(LOGIN, signedIn());
    await press("Sign in");
    await screen.findByText("the game");
  });

  it("asks for what is missing without asking the server", async () => {
    await open();
    await press("Sign in");
    expect(screen.getByRole("alert").textContent).toBe("Enter your email.");
    type("Email", "player@example.com");
    await press("Sign in");
    expect(screen.getByRole("alert").textContent).toBe("Enter your password.");
    expect(api.sent).toHaveLength(0);
  });

  it("sends one request, however often it is submitted", async () => {
    let answer = (_: unknown) => {};
    api.answer(LOGIN, () => new Promise((resolve) => (answer = resolve)));
    await open();
    await signIn();
    const field = screen.getByLabelText("Password");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      // The keyboard's return key works even while the button is off.
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.keyDown(field, { key: "Enter" });
    });
    expect(api.to(LOGIN)).toHaveLength(1);
    await act(async () => answer(signedIn()));
    await screen.findByText("the game");
  });

  it("can show the password", async () => {
    await open();
    const field = screen.getByLabelText<HTMLInputElement>("Password");
    expect(field.type).toBe("password");
    await press("Show password");
    expect(field.type).toBe("text");
  });
});

describe("signing up", () => {
  const signUp = async () => {
    type("Email", "player@example.com");
    type("Password", "password");
    await press("Create account");
  };

  it("confirms the email with a code and signs in", async () => {
    api.answer(REGISTER, { message: "We sent you a code." });
    api.answer(VERIFY, { message: "ok" });
    await open();
    await press("Create an account");
    await signUp();
    await screen.findByText(/player@example\.com/);
    type("6-digit code", "123456");
    await press("Confirm");

    await screen.findByText("the game");
    expect(api.to(VERIFY)[0].body).toMatchObject({
      email: "player@example.com",
      otp: "123456",
      password: "password",
    });
  });

  it("can start with this step", async () => {
    await open({ initialStep: "sign-up" });
    screen.getByRole("button", { name: "Create account" });
  });

  it("says that a password is too short", async () => {
    await open({ initialStep: "sign-up" });
    type("Email", "player@example.com");
    type("Password", "short");
    await press("Create account");
    expect(screen.getByRole("alert").textContent).toMatch(/8 characters/);
    expect(api.sent).toHaveLength(0);
  });

  it("sends a new code", async () => {
    api.answer(REGISTER, { message: "We sent you a new code." });
    await open({ initialStep: "sign-up" });
    await signUp();
    await press("Send a new code");
    expect(api.to(REGISTER)).toHaveLength(2);
    await screen.findByText("We sent you a new code.");
  });

  it("goes on with the email code when signing in without a confirmed email", async () => {
    api.answer(
      LOGIN,
      new Refusal(403, "EMAIL_NOT_VERIFIED", "We sent you a code.")
    );
    await open();
    await signIn();
    await screen.findByText("We sent you a code.");

    api.answer(VERIFY, { message: "ok" });
    api.answer(LOGIN, signedIn());
    type("6-digit code", "123456");
    await press("Confirm");
    await screen.findByText("the game");
  });

  it("doesn't tell a person to pass a bot check that the app can't show", async () => {
    api.answer(REGISTER, new Refusal(403, "BOT_CHECK_FAILED", "Try again."));
    await open({ initialStep: "sign-up" });
    await signUp();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "New accounts can't be created in the app right now."
    );
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("bot check")
    );
  });
});

describe("the second step", () => {
  it("takes the authenticator app's code", async () => {
    api.answer(LOGIN, needsCode("totp"));
    api.answer(MFA, signedIn());
    await open();
    await signIn();
    await screen.findByText(
      "Enter the 6-digit code from your authenticator app."
    );
    expect(
      screen.queryByRole("button", { name: "Send a new code" })
    ).toBeNull();
    type("6-digit code", "12 34-56");
    await press("Verify");
    await screen.findByText("the game");
    expect(api.to(MFA)[0].body).toMatchObject({
      sessionChallenge: "challenge-1",
      code: "123456",
    });
  });

  it("takes a recovery code", async () => {
    api.answer(LOGIN, needsCode("totp"));
    api.answer(MFA, signedIn());
    await open();
    await signIn();
    await press("Can't use your authenticator app? Use a recovery code");
    type("Recovery code", " ABCD-EFGH ");
    await press("Sign in");
    await screen.findByText("the game");
    expect(api.to(MFA)[0].body).toMatchObject({ recoveryCode: "ABCD-EFGH" });
  });

  it("sends the emailed code again", async () => {
    api.answer(LOGIN, needsCode("email"));
    api.answer(RESEND, { message: "Sent again." });
    await open();
    await signIn();
    await screen.findByText(/emailed you/);
    expect(screen.queryByText(/recovery code/)).toBeNull();
    await press("Send a new code");
    await screen.findByText("Sent again.");
  });

  it("starts over when the sign-in has expired", async () => {
    api.answer(LOGIN, needsCode("email"));
    api.answer(RESEND, new Refusal(401, "AUTHENTICATION_ERROR", "Expired"));
    await open();
    await signIn();
    await press("Send a new code");
    await screen.findByRole("button", { name: "Sign in" });
    expect(screen.getByRole("alert").textContent).toBe(
      "That sign-in has expired. Please sign in again."
    );
  });

  it("needs all six digits", async () => {
    api.answer(LOGIN, needsCode("totp"));
    await open();
    await signIn();
    type("6-digit code", "123");
    await press("Verify");
    expect(screen.getByRole("alert").textContent).toBe(
      "Enter the 6-digit code."
    );
    expect(api.to(MFA)).toHaveLength(0);
  });
});

it("resets a forgotten password and signs in with the new one", async () => {
  api.answer("/api/auth/forgot-password", { message: "If it exists…" });
  api.answer("/api/auth/reset-password", { message: "Changed." });
  await open();
  type("Email", "player@example.com");
  await press("Forgot password?");
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe(
    "player@example.com"
  );
  await press("Send reset code");
  await screen.findByText("If it exists…");
  type("6-digit code", "123456");
  type("New password", "new password");
  await press("Change password");

  await screen.findByText("the game");
  expect(api.to("/api/auth/reset-password")[0].body).toMatchObject({
    email: "player@example.com",
    otp: "123456",
    newPassword: "new password",
  });
  expect(api.to(LOGIN)[0].body).toMatchObject({ password: "new password" });
});

it("uses the app's colours", async () => {
  await open({ theme: { primaryColor: "rgb(1, 2, 3)" } });
  expect(
    getComputedStyle(screen.getByRole("button", { name: "Sign in" }))
      .backgroundColor
  ).toBe("rgb(1, 2, 3)");
});
