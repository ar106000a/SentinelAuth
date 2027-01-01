import { SentinelAuthError, type LoginResponse } from "@sentinelauth/sdk/core";
import { useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import { useSentinelAuth } from "./hooks.js";
import {
  CodeField,
  ErrorText,
  Field,
  LinkButton,
  Paragraph,
  PasswordField,
  PrimaryButton,
} from "./parts.js";
import { resolveTheme, type SentinelAuthTheme } from "./theme.js";
import { useTask } from "./useTask.js";

const MIN_PASSWORD_LENGTH = 8;

type Step =
  | { name: "sign-in" | "sign-up" | "forgot" | "reset" }
  | { name: "confirm-email"; from: "sign-in" | "sign-up" }
  | { name: "code" | "recovery"; challenge: string; method?: string };

export interface SentinelAuthFlowProps {
  initialStep?: "sign-in" | "sign-up";
  theme?: SentinelAuthTheme;
}

/** Something the person has to correct before the server is asked. */
class Incomplete extends Error {}

const required = (value: string, message: string) => {
  if (!value) throw new Incomplete(message);
  return value;
};

/**
 * Sign in, sign up, email code, password reset and second step on one screen.
 * Show it inside `<SignedOut>`: it disappears once the user is signed in.
 */
export function SentinelAuthFlow({
  initialStep = "sign-in",
  theme: ownTheme,
}: SentinelAuthFlowProps) {
  const sdk = useSentinelAuth();
  const theme = resolveTheme(useColorScheme() === "dark", ownTheme);

  const [step, setStep] = useState<Step>({ name: initialStep });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const { busy, error, run, clearError } = useTask(messageOf);

  const go = (next: Step, message = "") => {
    setStep(next);
    setCode("");
    setNotice(message);
    clearError();
  };
  const enteredEmail = () => required(email.trim(), "Enter your email.");
  const enteredCode = () =>
    required(code.length === 6 ? code : "", "Enter the 6-digit code.");
  const newPassword = () =>
    required(
      password.length >= MIN_PASSWORD_LENGTH ? password : "",
      `Use a password with at least ${MIN_PASSWORD_LENGTH} characters.`
    );

  const logIn = async () => {
    const address = enteredEmail();
    let result: LoginResponse;
    try {
      result = await sdk.login(
        address,
        required(password, "Enter your password.")
      );
    } catch (err) {
      if (codeOf(err) !== "EMAIL_NOT_VERIFIED") throw err;
      go({ name: "confirm-email", from: "sign-in" }, messageOf(err));
      return;
    }
    if (result.mfaRequired) {
      go({
        name: "code",
        challenge: result.sessionChallenge,
        method: result.mfaMethod,
      });
    }
  };
  const signUp = async () => {
    const { message } = await sdk.register(enteredEmail(), newPassword());
    go({ name: "confirm-email", from: "sign-up" }, message);
  };
  const confirmEmail = async () => {
    await sdk.verifyEmail(email.trim(), enteredCode(), password);
    // If signing in fails now, the person can go on from there.
    go({ name: "sign-in" });
    await logIn();
  };
  const resendEmailCode = async () => {
    // Signing up again with an unconfirmed email sends a new code.
    const { message } = await sdk.register(email.trim(), password);
    setCode("");
    setNotice(message);
  };
  const sendResetCode = async () => {
    const { message } = await sdk.forgotPassword(enteredEmail());
    setPassword("");
    go({ name: "reset" }, message);
  };
  const resetPassword = async () => {
    await sdk.resetPassword(email.trim(), enteredCode(), newPassword());
    go({ name: "sign-in" });
    await logIn();
  };
  const resendSignInCode = async (challenge: string) => {
    try {
      const { message } = await sdk.resendMfaCode(challenge);
      setCode("");
      setNotice(message);
    } catch (err) {
      if (!(err instanceof SentinelAuthError) || err.statusCode !== 401) {
        throw err;
      }
      // Too late, or too many wrong codes: only a new sign-in helps.
      go({ name: "sign-in" });
      throw new Incomplete("That sign-in has expired. Please sign in again.");
    }
  };

  const emailField = (
    <Field
      theme={theme}
      label="Email"
      value={email}
      onChangeText={setEmail}
      inputMode="email"
      autoComplete="email"
      // Lets iOS save the email together with the password.
      textContentType="username"
    />
  );
  const passwordField = (
    label: string,
    kind: "current-password" | "new-password",
    submit: () => Promise<void>
  ) => (
    <PasswordField
      theme={theme}
      label={label}
      value={password}
      onChangeText={setPassword}
      autoComplete={kind}
      onSubmitEditing={() => void run(submit)}
    />
  );
  const codeField = <CodeField theme={theme} value={code} onChange={setCode} />;
  const button = (title: string, action: () => Promise<void>) => (
    <PrimaryButton
      theme={theme}
      title={title}
      busy={busy}
      onPress={() => void run(action)}
    />
  );
  const link = (title: string, onPress: () => void) => (
    <LinkButton theme={theme} title={title} busy={busy} onPress={onPress} />
  );
  const backToSignIn = link("Back to sign in", () => go({ name: "sign-in" }));

  const screen = (
    title: string,
    parts: {
      text?: ReactNode;
      fields: ReactNode;
      button: ReactNode;
      links: ReactNode;
    }
  ) => (
    <>
      <Paragraph theme={theme} heading>
        {title}
      </Paragraph>
      {parts.text && <Paragraph theme={theme}>{parts.text}</Paragraph>}
      {notice !== "" && <Paragraph theme={theme}>{notice}</Paragraph>}
      {parts.fields}
      <ErrorText theme={theme} message={error} />
      {parts.button}
      <View>{parts.links}</View>
    </>
  );

  const content = () => {
    switch (step.name) {
      case "sign-in":
        return screen("Sign in", {
          fields: (
            <>
              {emailField}
              {passwordField("Password", "current-password", logIn)}
            </>
          ),
          button: button("Sign in", logIn),
          links: (
            <>
              {link("Forgot password?", () => go({ name: "forgot" }))}
              {link("Create an account", () => go({ name: "sign-up" }))}
            </>
          ),
        });
      case "sign-up":
        return screen("Create your account", {
          fields: (
            <>
              {emailField}
              {passwordField("Password", "new-password", signUp)}
            </>
          ),
          button: button("Create account", signUp),
          links: link("I already have an account", () =>
            go({ name: "sign-in" })
          ),
        });
      case "confirm-email":
        return screen("Confirm your email", {
          text:
            step.from === "sign-in"
              ? `Confirm ${email.trim()} to finish signing in. The password you just entered will be your password.`
              : `Enter the code for ${email.trim()}.`,
          fields: codeField,
          button: button("Confirm", confirmEmail),
          links: (
            <>
              {link("Send a new code", () => void run(resendEmailCode))}
              {backToSignIn}
            </>
          ),
        });
      case "forgot":
        return screen("Reset your password", {
          text: "Enter your email and we'll send you a code to reset your password.",
          fields: emailField,
          button: button("Send reset code", sendResetCode),
          links: backToSignIn,
        });
      case "reset":
        return screen("Choose a new password", {
          fields: (
            <>
              {codeField}
              {passwordField("New password", "new-password", resetPassword)}
            </>
          ),
          button: button("Change password", resetPassword),
          links: backToSignIn,
        });
      case "code": {
        const { challenge, method } = step;
        return screen("Enter your code", {
          text:
            method === "email"
              ? "This sign-in looked unusual, so we emailed you a 6-digit code. Your account isn't locked: enter the code to finish signing in."
              : "Enter the 6-digit code from your authenticator app.",
          fields: codeField,
          button: button("Verify", async () => {
            await sdk.verifyMfa(challenge, enteredCode());
          }),
          links: (
            <>
              {method === "email"
                ? link(
                    "Send a new code",
                    () => void run(() => resendSignInCode(challenge))
                  )
                : link(
                    "Can't use your authenticator app? Use a recovery code",
                    () => go({ ...step, name: "recovery" })
                  )}
              {backToSignIn}
            </>
          ),
        });
      }
      case "recovery": {
        const signInWithRecoveryCode = async () => {
          await sdk.verifyRecoveryCode(
            step.challenge,
            required(code.trim(), "Enter a recovery code.")
          );
        };
        return screen("Use a recovery code", {
          text: "Enter one of the codes you saved when you turned on two-factor. It works once.",
          fields: (
            <Field
              theme={theme}
              label="Recovery code"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoComplete="off"
              onSubmitEditing={() => void run(signInWithRecoveryCode)}
            />
          ),
          button: button("Sign in", signInWithRecoveryCode),
          links: link("Back to the authenticator app", () =>
            go({ ...step, name: "code" })
          ),
        });
      }
    }
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.fill, { backgroundColor: theme.backgroundColor }]}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        // Otherwise the first tap on a button only closes the keyboard.
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.form}>{content()}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const codeOf = (err: unknown) => (err as { code?: string } | null)?.code;

function messageOf(err: unknown): string {
  if (codeOf(err) === "BOT_CHECK_FAILED") {
    console.warn(
      "SentinelAuth: the bot check is on for this app (Dashboard → Settings). It needs a web page, so nobody can sign up in a mobile app while it is on."
    );
    return "New accounts can't be created in the app right now.";
  }
  return err instanceof Error
    ? err.message
    : "Something went wrong. Please try again.";
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: 24 },
  form: { alignSelf: "center", gap: 16, maxWidth: 420, width: "100%" },
});
