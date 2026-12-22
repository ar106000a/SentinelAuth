import { defineCustomElement, HTMLElementBase } from "./platform.js";
import type { SentinelAuth } from "../index.js";
import type { UserVerifyEmailResponse } from "@sentinelauth/types";
import "./otp-input.js";
import type { SentinelAuthOtpElement } from "./otp-input.js";

const TEMPLATE = /* html */ `
<style>
  :host {
    display: block;
    font-family: var(--sentinel-font-family, system-ui, -apple-system, sans-serif);
    color: var(--sentinel-text-color, #1f2937);
    font-size: 0.9375rem;
  }
  p {
    margin: 0 0 0.75rem 0;
    max-width: var(--sentinel-max-width, 360px);
  }
  p:empty { display: none; }
  .verify-email { font-weight: 600; overflow-wrap: anywhere; }
  .status, .password-note { font-size: 0.875rem; }
  .status.error { color: var(--sentinel-error-color, #dc2626); }
  .resend {
    margin-top: 0.75rem;
    padding: 0;
    background: none;
    border: none;
    color: var(--sentinel-primary-color, #2563eb);
    font: inherit;
    font-size: 0.8125rem;
    text-decoration: underline;
    cursor: pointer;
  }
  .resend:hover:not(:disabled) { color: var(--sentinel-primary-hover-color, #1d4ed8); }
  .resend:disabled { opacity: 0.6; cursor: not-allowed; }
</style>

<p class="verify-heading"><span class="before"></span><strong class="verify-email"></strong><span class="after"></span></p>
<p class="status" role="status"></p>
<p class="password-note"></p>
<sentinel-auth-otp></sentinel-auth-otp>
<button type="button" class="resend" part="resend">Send a new code</button>
`;

export interface VerifyEmailStart {
  sdk: SentinelAuth;
  email: string;
  /** Sent with the code: it becomes the account's password. */
  password: string;
  /** Where the person came from, which decides the wording. */
  from: "sign-up" | "sign-in";
  /** The API's answer to the attempt that led here. */
  message?: string;
}

/**
 * The step that confirms an email address with the emailed code. Shared by
 * the sign-in and sign-up flows. Dispatches "sentinel-email-verified".
 */
export class SentinelAuthVerifyEmailElement extends HTMLElementBase {
  private current: VerifyEmailStart | null = null;
  private otpEl: SentinelAuthOtpElement;
  private statusEl: HTMLElement;
  private resendBtn: HTMLButtonElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;
    this.otpEl = shadow.querySelector("sentinel-auth-otp")!;
    this.statusEl = shadow.querySelector(".status")!;
    this.resendBtn = shadow.querySelector(".resend")!;
    this.otpEl.addEventListener("sentinel-otp-submit", this.handleSubmit);
    this.resendBtn.addEventListener("click", this.handleResend);
  }

  start(options: VerifyEmailStart) {
    this.current = options;
    const signIn = options.from === "sign-in";
    this.setText(".before", signIn ? "Confirm " : "We sent a code to ");
    this.setText(".verify-email", options.email);
    this.setText(
      ".after",
      signIn ? " to finish signing in." : ". Enter it below."
    );
    this.setText(
      ".password-note",
      signIn ? "The password you just entered will be your password." : ""
    );
    this.showStatus(options.message ?? "");
    this.otpEl.reset();
  }

  /** Call once the step is visible. */
  focusCode() {
    this.otpEl.shadowRoot
      ?.querySelector<HTMLInputElement>("input.digit")
      ?.focus();
  }

  /** Forgets the email and password. */
  clear() {
    this.current = null;
    this.otpEl.reset();
  }

  private setText(selector: string, text: string) {
    this.shadowRoot!.querySelector(selector)!.textContent = text;
  }

  private showStatus(message: string, isError = false) {
    this.statusEl.textContent = message;
    this.statusEl.classList.toggle("error", isError);
  }

  private handleSubmit = async (e: Event) => {
    const { code } = (e as CustomEvent<{ code: string }>).detail;
    const { current } = this;
    if (!current) return;
    try {
      const response = await current.sdk.verifyEmail(
        current.email,
        code,
        current.password
      );
      this.clear();
      this.dispatchEvent(
        new CustomEvent<{ email: string; response: UserVerifyEmailResponse }>(
          "sentinel-email-verified",
          { detail: { email: current.email, response } }
        )
      );
    } catch (err) {
      this.otpEl.showError(
        err instanceof Error ? err.message : "Verification failed"
      );
    } finally {
      this.otpEl.finishSubmitting();
    }
  };

  private handleResend = async () => {
    const { current } = this;
    if (!current) return;
    this.resendBtn.disabled = true;
    try {
      // Signing up again with an unconfirmed email sends a new code.
      const { message } = await current.sdk.register(
        current.email,
        current.password
      );
      this.otpEl.reset();
      this.showStatus(message);
    } catch (err) {
      this.showStatus(
        err instanceof Error ? err.message : "Couldn't send a new code",
        true
      );
    } finally {
      this.resendBtn.disabled = false;
    }
  };
}

defineCustomElement(
  "sentinel-auth-verify-email",
  SentinelAuthVerifyEmailElement
);
