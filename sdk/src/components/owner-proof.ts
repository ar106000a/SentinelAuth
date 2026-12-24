import type { MfaProof, SentinelAuth } from "../index.js";
import { messageOf, MFA_STYLES } from "./mfa-styles.js";
import { defineCustomElement, HTMLElementBase } from "./platform.js";

const TEMPLATE = /* html */ `
<style>${MFA_STYLES}
  .fields { display: flex; flex-direction: column; gap: 0.5rem; }
</style>
<div class="fields">
  <div class="field password-field">
    <label for="password">Password</label>
    <input id="password" class="password-input" type="password" autocomplete="current-password">
  </div>
  <div class="field email-field" hidden>
    <p>Your account has no password, so we email you a code instead.</p>
    <button type="button" class="send-btn">Email me a code</button>
    <label for="email-code">Code from the email</label>
    <input id="email-code" class="email-code-input" type="text" inputmode="numeric" autocomplete="off">
  </div>
  <p class="note" role="status" hidden></p>
  <div class="error" role="alert"></div>
</div>
`;

/**
 * Part of the two-factor components: asks who is there before something
 * changes. A password, or an emailed code for accounts without one.
 */
export class SentinelAuthProofElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private hasPassword = true;
  private passwordInput: HTMLInputElement;
  private codeInput: HTMLInputElement;
  private sendBtn: HTMLButtonElement;
  private noteEl: HTMLElement;
  private errorEl: HTMLElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;
    this.passwordInput = shadow.querySelector(".password-input")!;
    this.codeInput = shadow.querySelector(".email-code-input")!;
    this.sendBtn = shadow.querySelector(".send-btn")!;
    this.noteEl = shadow.querySelector(".note")!;
    this.errorEl = shadow.querySelector(".error")!;
    this.sendBtn.addEventListener("click", () => void this.sendCode());
    shadow.addEventListener("keydown", (e) => {
      if (
        (e as KeyboardEvent).key === "Enter" &&
        e.target instanceof HTMLInputElement
      ) {
        this.dispatchEvent(new CustomEvent("sentinel-proof-submit"));
      }
    });
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
  }

  setHasPassword(hasPassword: boolean) {
    this.hasPassword = hasPassword;
    this.shadowRoot!.querySelector<HTMLElement>(".password-field")!.hidden =
      !hasPassword;
    this.shadowRoot!.querySelector<HTMLElement>(".email-field")!.hidden =
      hasPassword;
  }

  /** What was entered, or null after telling the person what is missing. */
  read(): MfaProof | null {
    this.showError("");
    if (this.hasPassword) {
      if (this.passwordInput.value) {
        return { password: this.passwordInput.value };
      }
      this.showError("Enter your password.");
      return null;
    }
    const emailCode = this.codeInput.value.replace(/\D/g, "");
    if (emailCode.length === 6) return { emailCode };
    this.showError("Enter the 6-digit code we emailed you.");
    return null;
  }

  showError(message: string) {
    this.errorEl.textContent = message;
    this.passwordInput.classList.toggle("invalid", message !== "");
    this.codeInput.classList.toggle("invalid", message !== "");
  }

  focusInput() {
    (this.hasPassword ? this.passwordInput : this.sendBtn).focus();
  }

  reset() {
    this.passwordInput.value = "";
    this.codeInput.value = "";
    this.noteEl.hidden = true;
    this.showError("");
  }

  private async sendCode() {
    this.showError("");
    this.sendBtn.disabled = true;
    try {
      const token = await this.sdk?.getValidAccessToken();
      if (!this.sdk || !token) throw new Error("Please sign in again.");
      await this.sdk.sendMfaEmailCode(token);
      this.noteEl.textContent = "We emailed you a code.";
      this.noteEl.hidden = false;
      this.codeInput.focus();
    } catch (err) {
      this.showError(messageOf(err));
    } finally {
      this.sendBtn.disabled = false;
    }
  }
}

defineCustomElement("sentinel-auth-proof", SentinelAuthProofElement);
