import { defineCustomElement, HTMLElementBase } from "./platform.js";
import { type SentinelAuth } from "../index";
import { SentinelAuthOtpElement } from "./otp-input";
import "./otp-input";
import "./owner-proof.js";
import type { SentinelAuthProofElement } from "./owner-proof.js";

const template = `
    <style>
  :host {
    display: block;
    font-family: var(--sentinel-font-family, system-ui, -apple-system, sans-serif);
    --_primary: var(--sentinel-primary-color, #2563eb);
    --_primary-hover: var(--sentinel-primary-hover-color, #1d4ed8);
    --_error: var(--sentinel-error-color, #dc2626);
    --_text: var(--sentinel-text-color, #1f2937);
    --_muted: var(--sentinel-muted-text-color, #6b7280);
    --_border: var(--sentinel-border-color, #d1d5db);
    --_bg: var(--sentinel-background-color, #ffffff);
    --_radius: var(--sentinel-border-radius, 8px);
    --_spacing: var(--sentinel-spacing, 1rem);
  }

  .container {
    display: flex;
    flex-direction: column;
    gap: var(--_spacing);
    background: var(--_bg);
    padding: var(--sentinel-padding, 1.5rem);
    border-radius: var(--_radius);
    max-width: var(--sentinel-max-width, 360px);
  }


  button.primary {
    background: var(--_primary);
    color: var(--sentinel-button-text-color, #ffffff);
    border: none;
    padding: 0.625rem 1rem;
    border-radius: var(--_radius);
    font-size: 1rem;
    font-weight: 500;
    cursor: pointer;
  }
  button.primary:hover:not(:disabled) { background: var(--_primary-hover); }
  button.primary:disabled { opacity: 0.6; cursor: not-allowed; }

  sentinel-auth-otp::part(submit){
    display:none;
  }

  .form-error { color: var(--_error); font-size: 0.875rem; min-height: 1.25rem; }
</style>

<div class="container">

  <sentinel-auth-proof></sentinel-auth-proof>
    <sentinel-auth-otp></sentinel-auth-otp>
    <button class='primary submit-btn'> Disable MFA </button>

  <div class="form-error error-message" role="alert"></div>
</div>
 `;

export class SentinelAuthMfaDisableElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private otpEl: SentinelAuthOtpElement;
  private proofEl: SentinelAuthProofElement;
  private submitBtn: HTMLButtonElement;
  private errorEl: HTMLElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = template;
    this.otpEl = shadow.querySelector("sentinel-auth-otp")!;
    this.proofEl = shadow.querySelector("sentinel-auth-proof")!;
    this.submitBtn = shadow.querySelector(".submit-btn")!;
    this.errorEl = shadow.querySelector(".form-error")!;

    this.submitBtn.addEventListener(
      "click",
      this.handleSubmit as EventListener
    );
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    this.proofEl.setSdk(sdk);
    void sdk
      .getMfaStatus()
      .then((status) => this.proofEl.setHasPassword(status.hasPassword))
      .catch(() => {
        // Keep asking for the password; the API decides.
      });
  }

  handleSubmit = async () => {
    const accessToken = await this.sdk?.getValidAccessToken();
    if (!this.sdk) {
      this.setFormError("SDK not connected. Start over again!");
      return;
    }
    if (!accessToken) {
      this.setFormError("Please sign in again to change two-factor settings.");
      return;
    }
    const proof = this.proofEl.read();
    if (!proof) return;
    const code = this.otpEl.readOtp();
    if (code.length !== 6) {
      this.errorEl.textContent = "Please enter the 6-digit code.";
      return;
    }

    this.submitBtn.disabled = true;
    this.submitBtn.textContent = "Disabling...";
    try {
      const result = await this.sdk.disableMfa(
        accessToken,
        proof.password ?? "",
        code,
        proof.emailCode
      );

      this.dispatchEvent(
        new CustomEvent("sentinel-mfa-disable-complete", {
          detail: { message: result.message },
          bubbles: true,
          composed: true,
        })
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Something went wrong!";
      if (message.toLowerCase() === "invalid password!") {
        this.proofEl.showError(message);
      } else {
        this.otpEl.showError(message);
      }

      this.dispatchEvent(
        new CustomEvent("sentinel-mfa-disable-error", {
          detail: { message: message },
          composed: true,
          bubbles: true,
        })
      );
    } finally {
      this.otpEl.finishSubmitting();
      this.submitBtn.disabled = false;
      this.submitBtn.textContent = "Disable MFA";
    }
  };
  reset() {
    this.errorEl.textContent = "";
    this.proofEl.reset();
    this.otpEl.reset();
  }
  setFormError(error: string) {
    this.errorEl.textContent = error;
  }
}
defineCustomElement("sentinel-auth-mfa-disable", SentinelAuthMfaDisableElement);
