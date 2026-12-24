import type { SentinelAuth } from "../index.js";
import { messageOf, MFA_STYLES, showStep } from "./mfa-styles.js";
import "./new-phone.js";
import type { SentinelAuthNewPhoneElement } from "./new-phone.js";
import "./otp-input.js";
import type { SentinelAuthOtpElement } from "./otp-input.js";
import "./owner-proof.js";
import type { SentinelAuthProofElement } from "./owner-proof.js";
import { defineCustomElement, HTMLElementBase } from "./platform.js";

const TEMPLATE = /* html */ `
<style>${MFA_STYLES}
  .container:not(:has(.step.active)) { display: none; }
  sentinel-auth-otp::part(submit) { display: none; }
</style>
<div class="container">
  <div class="step" data-step="idle">
    <p class="left"></p>
    <button type="button" class="start-btn">Make new recovery codes</button>
  </div>
  <div class="step" data-step="prove">
    <p>Your old codes keep working until you confirm that you saved the new ones.</p>
    <sentinel-auth-proof></sentinel-auth-proof>
    <p>Code from your authenticator app:</p>
    <sentinel-auth-otp></sentinel-auth-otp>
    <button type="button" class="primary prove-btn">Make new codes</button>
    <button type="button" class="link cancel-btn">Cancel</button>
  </div>
  <div class="step" data-step="codes">
    <sentinel-auth-new-phone></sentinel-auth-new-phone>
  </div>
</div>
`;

/**
 * How many recovery codes the signed-in user has left, and new ones. Shows
 * nothing while two-factor is off.
 */
export class SentinelAuthRecoveryCodesElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private proofEl: SentinelAuthProofElement;
  private otpEl: SentinelAuthOtpElement;
  private codesEl: SentinelAuthNewPhoneElement;
  private proveBtn: HTMLButtonElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;
    this.proofEl = shadow.querySelector("sentinel-auth-proof")!;
    this.otpEl = shadow.querySelector("sentinel-auth-otp")!;
    this.codesEl = shadow.querySelector("sentinel-auth-new-phone")!;
    this.proveBtn = shadow.querySelector(".prove-btn")!;

    shadow.querySelector(".start-btn")!.addEventListener("click", () => {
      showStep(shadow, "prove");
      this.proofEl.focusInput();
    });
    shadow
      .querySelector(".cancel-btn")!
      .addEventListener("click", () => this.reset());
    this.proveBtn.addEventListener("click", () => void this.prove());
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    this.proofEl.setSdk(sdk);
    void this.refresh();
  }

  /** Asks the API again, for example after two-factor was turned on. */
  async refresh() {
    try {
      const status = await this.sdk?.getMfaStatus();
      if (!status) return;
      this.proofEl.setHasPassword(status.hasPassword);
      const left = status.recoveryCodesLeft ?? 0;
      this.shadowRoot!.querySelector(".left")!.textContent =
        left === 0
          ? "You have no recovery codes left. Make new ones now: without them, losing your phone locks you out."
          : `You have ${left} recovery ${left === 1 ? "code" : "codes"} left.`;
      showStep(this.shadowRoot!, status.mfaEnabled ? "idle" : "");
    } catch {
      showStep(this.shadowRoot!, "");
    }
  }

  reset() {
    this.proofEl.reset();
    this.otpEl.reset();
    this.codesEl.reset();
    showStep(this.shadowRoot!, "idle");
  }

  private async prove() {
    const proof = this.proofEl.read();
    if (!proof) return;
    const code = this.otpEl.readOtp();
    if (code.length !== 6) {
      this.otpEl.showError("Enter the 6-digit code.");
      return;
    }
    this.proveBtn.disabled = true;
    try {
      const { sdk, token } = await this.session();
      const { setupToken, recoveryCodes } = await sdk.newRecoveryCodes(token, {
        ...proof,
        code,
      });
      this.proofEl.reset();
      this.otpEl.reset();
      this.codesEl.showCodes(recoveryCodes, {
        finishLabel: "Use the new codes",
        finish: async () => {
          const { sdk, token } = await this.session();
          await sdk.enableMfa(token, setupToken);
          this.dispatchEvent(
            new CustomEvent("sentinel-recovery-codes-renewed", {
              bubbles: true,
              composed: true,
            })
          );
          await this.refresh();
        },
      });
      showStep(this.shadowRoot!, "codes");
    } catch (err) {
      this.proofEl.showError(messageOf(err));
      this.otpEl.reset();
    } finally {
      this.proveBtn.disabled = false;
    }
  }

  private async session() {
    const token = await this.sdk?.getValidAccessToken();
    if (!this.sdk || !token) throw new Error("Please sign in again.");
    return { sdk: this.sdk, token };
  }
}

defineCustomElement(
  "sentinel-auth-recovery-codes",
  SentinelAuthRecoveryCodesElement
);
