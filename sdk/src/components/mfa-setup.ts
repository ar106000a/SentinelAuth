import type { SentinelAuth } from "../index.js";
import { messageOf, MFA_STYLES, showStep } from "./mfa-styles.js";
import "./new-phone.js";
import type { SentinelAuthNewPhoneElement } from "./new-phone.js";
import "./owner-proof.js";
import type { SentinelAuthProofElement } from "./owner-proof.js";
import { defineCustomElement, HTMLElementBase } from "./platform.js";

const TEMPLATE = /* html */ `
<style>${MFA_STYLES}</style>
<div class="container">
  <div class="step active" data-step="idle">
    <p>Protect your account with a code from an authenticator app.</p>
    <button type="button" class="primary start-btn">Set up authenticator app</button>
  </div>
  <div class="step" data-step="prove">
    <p>First, confirm that it's you.</p>
    <sentinel-auth-proof></sentinel-auth-proof>
    <button type="button" class="primary prove-btn">Continue</button>
  </div>
  <div class="step" data-step="phone">
    <sentinel-auth-new-phone></sentinel-auth-new-phone>
  </div>
  <div class="error form-error" role="alert"></div>
</div>
`;

export class SentinelAuthMfaSetupElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private startBtn: HTMLButtonElement;
  private proveBtn: HTMLButtonElement;
  private proofEl: SentinelAuthProofElement;
  private phoneEl: SentinelAuthNewPhoneElement;
  private errorEl: HTMLElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;
    this.startBtn = shadow.querySelector(".start-btn")!;
    this.proveBtn = shadow.querySelector(".prove-btn")!;
    this.proofEl = shadow.querySelector("sentinel-auth-proof")!;
    this.phoneEl = shadow.querySelector("sentinel-auth-new-phone")!;
    this.errorEl = shadow.querySelector(".form-error")!;

    this.startBtn.addEventListener("click", () => void this.start());
    this.proveBtn.addEventListener("click", () => void this.prove());
    this.proofEl.addEventListener("sentinel-proof-submit", () =>
      this.proveBtn.click()
    );
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    this.proofEl.setSdk(sdk);
  }

  /**
   * Begins the setup. Not called when the element appears: the app decides
   * when, for example with a button of its own.
   */
  async start() {
    this.errorEl.textContent = "";
    this.startBtn.disabled = true;
    try {
      const { sdk } = await this.session();
      this.proofEl.reset();
      this.proofEl.setHasPassword((await sdk.getMfaStatus()).hasPassword);
      showStep(this.shadowRoot!, "prove");
      this.proofEl.focusInput();
    } catch (err) {
      this.errorEl.textContent = messageOf(err);
    } finally {
      this.startBtn.disabled = false;
    }
  }

  reset() {
    this.proofEl.reset();
    this.phoneEl.reset();
    this.errorEl.textContent = "";
    showStep(this.shadowRoot!, "idle");
  }

  private async session() {
    const token = await this.sdk?.getValidAccessToken();
    if (!this.sdk || !token) {
      throw new Error(
        "Please sign in again to set up two-factor authentication."
      );
    }
    return { sdk: this.sdk, token };
  }

  private async prove() {
    const proof = this.proofEl.read();
    if (!proof) return;
    this.proveBtn.disabled = true;
    try {
      const { sdk, token } = await this.session();
      const phone = await sdk.setupMfa(token, proof);
      this.proofEl.reset();
      this.phoneEl.start(phone, {
        finishLabel: "Turn on two-factor",
        confirm: async (code) => {
          const { sdk, token } = await this.session();
          const { setupToken } = phone;
          return (await sdk.confirmMfa(token, setupToken, code)).recoveryCodes;
        },
        finish: async () => {
          const { sdk, token } = await this.session();
          await sdk.enableMfa(token, phone.setupToken);
          this.dispatchEvent(
            new CustomEvent("sentinel-mfa-setup-complete", {
              bubbles: true,
              composed: true,
            })
          );
        },
      });
      showStep(this.shadowRoot!, "phone");
    } catch (err) {
      this.proofEl.showError(messageOf(err));
    } finally {
      this.proveBtn.disabled = false;
    }
  }
}

defineCustomElement("sentinel-auth-mfa-setup", SentinelAuthMfaSetupElement);
