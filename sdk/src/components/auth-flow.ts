import { defineCustomElement, HTMLElementBase } from "./platform.js";
import type { SentinelAuth } from "../index.js";
import type { LoginResponse, MfaVerifyResponse } from "@sentinelauth/types";
import { messageOf, MFA_STYLES } from "./mfa-styles.js";
import "./new-phone.js";
import type { SentinelAuthNewPhoneElement } from "./new-phone.js";
import "./login-form.js";
import "./otp-input.js";
import "./verify-email.js";
import type { SentinelAuthLoginElement } from "./login-form.js";
import type { SentinelAuthOtpElement } from "./otp-input.js";
import type { SentinelAuthVerifyEmailElement } from "./verify-email.js";

const TEMPLATE = /* html */ `
<style>${MFA_STYLES}
  .step.active { display: block; }
  .recovery-link, .resend { margin-top: 1rem; }
  .resend-status { margin: 0 0 1rem 0; }
  .resend-status:empty { display: none; }
  .resend-status.error { color: var(--_error); }
  .recovery-input { font-family: ui-monospace, monospace; }
  .mfa-heading {
    font-family: var(--sentinel-font-family, system-ui, -apple-system, sans-serif);
    color: var(--sentinel-text-color, #1f2937);
    font-size: 0.9375rem;
    margin: 0 0 1rem 0;
  }
</style>

<div class="step login-step active">
  <sentinel-auth-login></sentinel-auth-login>
</div>
<div class="step mfa-step">
  <p class="mfa-heading">Enter your 6-digit verification code.</p>
  <p class="resend-status" role="status"></p>
  <sentinel-auth-otp></sentinel-auth-otp>
  <button type="button" class="link resend" part="resend" hidden>Send a new code</button>
  <button type="button" class="link recovery-link" hidden>Can't use your phone? Use a recovery code</button>
</div>
<div class="step recovery-step">
  <form class="container">
    <p class="strong">Use a recovery code</p>
    <p>Enter one of the codes you saved when you turned on two-factor. It works once.</p>
    <div class="field">
      <label for="recovery-code">Recovery code</label>
      <input id="recovery-code" class="recovery-input" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
    </div>
    <div class="error recovery-error" role="alert"></div>
    <button type="submit" class="primary once-btn">Sign in once</button>
    <button type="button" class="lost-btn">I lost my phone: set up a new one</button>
    <button type="button" class="link back-link">Back to the authenticator app</button>
  </form>
</div>
<div class="step phone-step">
  <div class="container"><sentinel-auth-new-phone></sentinel-auth-new-phone></div>
</div>
<div class="step verify-step">
  <sentinel-auth-verify-email></sentinel-auth-verify-email>
</div>
`;

/** The MFA step's instruction, matched to how the code is delivered. */
export function mfaPrompt(method: "totp" | "email" | undefined): string {
  if (method === "totp")
    return "Enter the 6-digit code from your authenticator app.";
  if (method === "email") {
    return "This sign-in looked unusual, so we emailed you a 6-digit code. Your account isn't locked: enter the code to finish signing in.";
  }
  return "Enter your 6-digit verification code.";
}

export class SentinelAuthFlowElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private loginStep: HTMLElement;
  private mfaStep: HTMLElement;
  private verifyStep: HTMLElement;
  private recoveryStep: HTMLElement;
  private phoneStep: HTMLElement;
  private phoneEl: SentinelAuthNewPhoneElement;
  private recoveryInput: HTMLInputElement;
  private recoveryLink: HTMLButtonElement;
  private loginEl: SentinelAuthLoginElement;
  private otpEl: SentinelAuthOtpElement;
  private verifyEl: SentinelAuthVerifyEmailElement;
  private currentSessionChallenge: string | null = null;
  private mfaHeading: HTMLElement;
  private resendBtn: HTMLButtonElement;
  private resendStatus: HTMLElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;

    this.loginStep = shadow.querySelector(".login-step")!;
    this.mfaStep = shadow.querySelector(".mfa-step")!;
    this.mfaHeading = shadow.querySelector(".mfa-heading")!;
    this.resendBtn = shadow.querySelector(".resend")!;
    this.resendStatus = shadow.querySelector(".resend-status")!;
    this.loginEl = shadow.querySelector("sentinel-auth-login")!;
    this.otpEl = shadow.querySelector("sentinel-auth-otp")!;
    this.verifyStep = shadow.querySelector(".verify-step")!;
    this.recoveryStep = shadow.querySelector(".recovery-step")!;
    this.phoneStep = shadow.querySelector(".phone-step")!;
    this.phoneEl = shadow.querySelector("sentinel-auth-new-phone")!;
    this.recoveryInput = shadow.querySelector(".recovery-input")!;
    this.recoveryLink = shadow.querySelector(".recovery-link")!;
    this.verifyEl = shadow.querySelector("sentinel-auth-verify-email")!;

    this.loginEl.addEventListener(
      "sentinel-login-success",
      this.handleLoginResult as EventListener
    );
    this.loginEl.addEventListener(
      "sentinel-email-not-verified",
      this.handleEmailNotVerified as EventListener
    );
    this.verifyEl.addEventListener("sentinel-email-verified", () => {
      // The form still holds the email and password: finish signing in.
      this.showStep("login");
      void this.loginEl.submit();
    });
    this.resendBtn.addEventListener("click", this.handleResend);
    this.recoveryLink.addEventListener("click", () =>
      this.showStep("recovery")
    );
    shadow
      .querySelector(".back-link")!
      .addEventListener("click", () => this.showStep("mfa"));
    shadow
      .querySelector(".recovery-step form")!
      .addEventListener("submit", (e) => {
        e.preventDefault();
        void this.withRecoveryCode(async (sdk, challenge, code) =>
          this.complete(await sdk.verifyRecoveryCode(challenge, code))
        );
      });
    shadow
      .querySelector(".lost-btn")!
      .addEventListener(
        "click",
        () => void this.withRecoveryCode(this.replacePhone)
      );
    this.otpEl.addEventListener(
      "sentinel-otp-submit",
      this.handleOtpSubmit as EventListener
    );
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    this.loginEl.setSdk(sdk);
  }

  private handleLoginResult = (e: CustomEvent<LoginResponse>) => {
    const result = e.detail;

    if (result.mfaRequired) {
      // Login succeeded but MFA challenge is required — swap to OTP step
      this.currentSessionChallenge = result.sessionChallenge;
      this.mfaHeading.textContent = mfaPrompt(result.mfaMethod);
      // A person without an authenticator app has no recovery codes either.
      this.recoveryLink.hidden = result.mfaMethod !== "totp";
      this.resendBtn.hidden = result.mfaMethod !== "email";
      this.showResendStatus("");
      this.showStep("mfa");
      return;
    }

    // No MFA required — login is fully complete, bubble the final result up
    this.dispatchEvent(
      new CustomEvent<LoginResponse>("sentinel-auth-complete", {
        detail: result,
        bubbles: true,
        composed: true,
      })
    );
  };

  private handleEmailNotVerified = (
    e: CustomEvent<{ email: string; message: string }>
  ) => {
    if (!this.sdk) return;
    e.preventDefault();
    this.verifyEl.start({
      sdk: this.sdk,
      email: e.detail.email,
      password: this.loginEl.password,
      from: "sign-in",
      message: e.detail.message,
    });
    this.showStep("verify");
  };

  private handleOtpSubmit = async (e: Event) => {
    const { code } = (e as CustomEvent<{ code: string }>).detail;
    if (!this.sdk || !this.currentSessionChallenge) {
      this.otpEl.showError("Session expired. Please log in again.");
      this.showStep("login");
      return;
    }

    try {
      const result: MfaVerifyResponse = await this.sdk.verifyMfa(
        this.currentSessionChallenge,
        code
      );

      this.complete(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Verification failed";
      this.otpEl.showError(message);
    } finally {
      this.otpEl.finishSubmitting();
    }
  };

  private showResendStatus(message: string, isError = false) {
    this.resendStatus.textContent = message;
    this.resendStatus.classList.toggle("error", isError);
  }

  private handleResend = async () => {
    if (!this.sdk || !this.currentSessionChallenge) return;
    this.resendBtn.disabled = true;
    try {
      const { message } = await this.sdk.resendMfaCode(
        this.currentSessionChallenge
      );
      this.otpEl.reset();
      this.showResendStatus(message);
    } catch (err) {
      if ((err as { statusCode?: number })?.statusCode === 401) {
        // Too late, or too many wrong codes: only a new sign-in helps.
        this.otpEl.reset();
        this.showStep("login");
        this.loginEl.showError(
          "That sign-in has expired. Please sign in again."
        );
      } else {
        this.showResendStatus(messageOf(err), true);
      }
    } finally {
      this.resendBtn.disabled = false;
    }
  };

  private complete(result: MfaVerifyResponse) {
    this.clearRecovery();
    this.dispatchEvent(
      new CustomEvent<MfaVerifyResponse>("sentinel-auth-complete", {
        detail: result,
        bubbles: true,
        composed: true,
      })
    );
  }

  /** Runs what a button on the recovery step does, with the code entered. */
  private async withRecoveryCode(
    action: (
      sdk: SentinelAuth,
      sessionChallenge: string,
      recoveryCode: string
    ) => Promise<void>
  ) {
    const errorEl = this.recoveryStep.querySelector(".recovery-error")!;
    const buttons = this.recoveryStep.querySelectorAll("button");
    const code = this.recoveryInput.value.trim();
    if (!this.sdk || !this.currentSessionChallenge || !code) {
      errorEl.textContent = "Enter a recovery code.";
      return;
    }
    errorEl.textContent = "";
    buttons.forEach((button) => (button.disabled = true));
    try {
      await action(this.sdk, this.currentSessionChallenge, code);
    } catch (err) {
      errorEl.textContent = messageOf(err);
    } finally {
      buttons.forEach((button) => (button.disabled = false));
    }
  }

  private replacePhone = async (
    sdk: SentinelAuth,
    sessionChallenge: string,
    recoveryCode: string
  ) => {
    const phone = await sdk.startPhoneReplacement(
      sessionChallenge,
      recoveryCode
    );
    const { setupToken } = phone;
    this.phoneEl.start(phone, {
      finishLabel: "Use the new phone and sign in",
      confirm: async (code) =>
        (await sdk.confirmPhoneReplacement(setupToken, code)).recoveryCodes,
      finish: async () =>
        this.complete(await sdk.finishPhoneReplacement(setupToken)),
    });
    this.showStep("phone");
  };

  private clearRecovery() {
    this.recoveryInput.value = "";
    this.recoveryStep.querySelector(".recovery-error")!.textContent = "";
    this.phoneEl.reset();
  }

  private showStep(step: "login" | "mfa" | "verify" | "recovery" | "phone") {
    this.recoveryStep.classList.toggle("active", step === "recovery");
    this.phoneStep.classList.toggle("active", step === "phone");
    if (step === "recovery") this.recoveryInput.focus();
    this.loginStep.classList.toggle("active", step === "login");
    this.mfaStep.classList.toggle("active", step === "mfa");
    this.verifyStep.classList.toggle("active", step === "verify");
    if (step === "verify") this.verifyEl.focusCode();

    if (step === "mfa") {
      // Give focus to the first OTP box for immediate typing
      const firstInput = this.otpEl.shadowRoot?.querySelector(
        "input.digit"
      ) as HTMLInputElement | null;
      firstInput?.focus();
    }
  }

  /** Resets the whole flow back to the login step — useful if a tenant wants a "start over" affordance. */
  reset() {
    this.currentSessionChallenge = null;
    this.otpEl.reset();
    this.verifyEl.clear();
    this.clearRecovery();
    this.showStep("login");
  }
}

defineCustomElement("sentinel-auth-flow", SentinelAuthFlowElement);
