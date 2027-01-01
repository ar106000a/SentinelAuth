import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Appearance, Linking } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../example/App.js";
import {
  API_URL,
  KEY,
  phone,
  Refusal,
  server,
  signedIn,
} from "./testing/phone.js";

const STATUS = "/api/auth/mfa/status";
const DELETE = "/api/auth/delete-account";
let api: ReturnType<typeof server>;

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};

beforeEach(async () => {
  vi.stubEnv("EXPO_PUBLIC_SENTINEL_API_URL", API_URL);
  vi.stubEnv("EXPO_PUBLIC_SENTINEL_PUBLISHABLE_KEY", KEY);
  api = server({
    "/api/auth/login": signedIn(),
    [STATUS]: { mfaEnabled: false, hasPassword: true },
  });
  render(<App />);
  await screen.findByLabelText("Email");
  type("Email", "player@example.com");
  type("Password", "password");
  await press("Sign in");
  await screen.findByText("Playing as player@example.com");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("deletes the account and shows the sign-in screen", async () => {
  await press("Delete my account");
  await screen.findByLabelText("Your password");
  type("Your password", "wrong");
  api.answer(DELETE, new Refusal(401, "AUTHENTICATION_ERROR", "Wrong."));
  api.answer("/api/auth/refresh", signedIn(2));
  await press("Delete my account");
  expect((await screen.findByRole("alert")).textContent).toBe("Wrong.");

  type("Your password", "password");
  api.answer(DELETE, { message: "Deleted." });
  await press("Delete my account");
  await screen.findByLabelText("Email");
  expect(api.to(DELETE).at(-1)!.body).toEqual({ password: "password" });
});

it("asks for the authenticator code too when two-factor is on", async () => {
  api.answer(STATUS, { mfaEnabled: true, hasPassword: true });
  api.answer(DELETE, { message: "Deleted." });
  await press("Delete my account");
  await screen.findByLabelText("Your password");
  type("Your password", "password");
  type("Code from your authenticator app", "123456");
  await press("Delete my account");
  await screen.findByLabelText("Email");
  expect(api.to(DELETE)[0].body).toEqual({
    password: "password",
    code: "123456",
  });
});

it("asks for an emailed code when the account has no password", async () => {
  api.answer(STATUS, { mfaEnabled: false, hasPassword: false });
  api.answer("/api/auth/mfa/email-code", { message: "Sent." });
  api.answer(DELETE, { message: "Deleted." });
  await press("Delete my account");
  await press("Email me a code");
  await screen.findByText("Sent.");
  type("Code from the email", "654321");
  await press("Delete my account");
  await screen.findByLabelText("Email");
  expect(api.to(DELETE)[0].body).toEqual({ emailCode: "654321" });
});

it("turns two-factor on only after the recovery codes are saved", async () => {
  const open = vi.spyOn(Linking, "openURL").mockResolvedValue(true as never);
  api.answer("/api/auth/mfa/setup", {
    setupToken: "setup-1",
    secret: "JBSWY3DP",
    qrCodeDataUri: "data:,",
  });
  api.answer("/api/auth/mfa/confirm", { recoveryCodes: ["AAAA", "BBBB"] });
  api.answer("/api/auth/mfa/enable", { message: "On." });

  await press("Two-factor sign-in");
  await screen.findByLabelText("Your password");
  type("Your password", "password");
  await press("Set it up");
  await press("Open my authenticator app");
  expect(open.mock.calls[0][0]).toBe(
    "otpauth://totp/SentinelAuth%20Example%3Aplayer%40example.com?secret=JBSWY3DP&issuer=SentinelAuth%20Example"
  );
  type(/6-digit code/, "123456");
  await press("Continue");
  await screen.findByText(/AAAA/);
  expect(api.to("/api/auth/mfa/enable")).toHaveLength(0);

  await press("I saved them: turn on two-factor");
  await screen.findByText("Playing as player@example.com");
  expect(api.to("/api/auth/mfa/enable")[0].body).toEqual({
    setupToken: "setup-1",
  });
});

it.each(["light", "dark"] as const)(
  "has the sign-in screen's colour behind the status bar in %s mode",
  async (scheme) => {
    cleanup();
    phone.reset();
    vi.spyOn(Appearance, "getColorScheme").mockReturnValue(scheme);
    const { container } = render(<App />);
    const colours = new Set<string>();
    let element: Element | null = await screen.findByLabelText("Email");
    while ((element = element.parentElement) && element !== container) {
      const { backgroundColor } = getComputedStyle(element);
      if (backgroundColor !== "rgba(0, 0, 0, 0)") colours.add(backgroundColor);
    }
    const safeArea = container.firstElementChild!.firstElementChild!;
    expect([...colours]).toEqual([getComputedStyle(safeArea).backgroundColor]);
  }
);
