import type { MfaSetupResponse } from "@sentinelauth/types";
import { messageOf, MFA_STYLES, showStep } from "./mfa-styles.js";
import "./otp-input.js";
import type { SentinelAuthOtpElement } from "./otp-input.js";
import { defineCustomElement, HTMLElementBase } from "./platform.js";

const TEMPLATE = /* html */ `
<style>${MFA_STYLES}
  .qr-wrap {
    display: flex;
    justify-content: center;
    padding: 1rem;
    background: var(--sentinel-qr-background, #ffffff);
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
  }
  .qr-wrap img {
    width: var(--sentinel-qr-size, 180px);
    height: var(--sentinel-qr-size, 180px);
    image-rendering: pixelated;
  }
  .secret, .codes {
    font-family: ui-monospace, monospace;
    font-size: 0.8125rem;
    background: var(--sentinel-secret-background, #f3f4f6);
    padding: 0.5rem 0.75rem;
    border-radius: var(--_radius);
  }
  .secret { color: var(--_muted); word-break: break-all; text-align: center; }
  .codes { list-style: none; margin: 0; line-height: 1.7; user-select: all; }
  .check { display: flex; gap: 0.5rem; align-items: flex-start; font-weight: 400; }
</style>

<div class="step active" data-step="qr">
  <p>Scan this code with your authenticator app, then continue.</p>
  <div class="qr-wrap"><img alt="QR code for your authenticator app" /></div>
  <p>Or enter this key by hand:</p>
  <div class="secret"></div>
  <button type="button" class="primary continue-btn">I've added it, continue</button>
</div>

<div class="step" data-step="confirm">
  <p>Enter the 6-digit code your authenticator app shows now.</p>
  <sentinel-auth-otp></sentinel-auth-otp>
  <button type="button" class="link back-btn">Show the QR code again</button>
</div>

<div class="step" data-step="codes">
  <p class="strong">Save your recovery codes</p>
  <p>If you lose your phone, one of these gets you in. Each works once, and we can't show them again.</p>
  <ul class="codes"></ul>
  <div class="row">
    <button type="button" class="copy-btn">Copy</button>
    <button type="button" class="download-btn">Download</button>
  </div>
  <label class="check">
    <input type="checkbox" class="saved">
    I saved these somewhere other than my phone.
  </label>
  <div class="error" role="alert"></div>
  <button type="button" class="primary finish-btn" disabled></button>
</div>
`;

export interface NewPhoneSteps {
  /** Checks the app's first code and returns the recovery codes. */
  confirm: (code: string) => Promise<string[]>;
  /** The codes are saved: this makes the change count. */
  finish: () => Promise<void>;
  finishLabel: string;
}

/**
 * Part of the two-factor components: a new authenticator, and the recovery
 * codes that come with it. Nothing has changed for the account until
 * `finish`, so closing the page on the way locks nobody out.
 */
export class SentinelAuthNewPhoneElement extends HTMLElementBase {
  private steps: Partial<NewPhoneSteps> = {};
  private otpEl: SentinelAuthOtpElement;
  private savedEl: HTMLInputElement;
  private finishBtn: HTMLButtonElement;
  private errorEl: HTMLElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;
    this.otpEl = shadow.querySelector("sentinel-auth-otp")!;
    this.savedEl = shadow.querySelector(".saved")!;
    this.finishBtn = shadow.querySelector(".finish-btn")!;
    this.errorEl = shadow.querySelector(".error")!;

    const onClick = (selector: string, handler: () => void) =>
      shadow.querySelector(selector)!.addEventListener("click", handler);
    onClick(".continue-btn", () => {
      showStep(shadow, "confirm");
      this.otpEl.reset();
    });
    onClick(".back-btn", () => showStep(shadow, "qr"));
    onClick(".copy-btn", () => void this.copy());
    onClick(".download-btn", () => this.download());
    onClick(".finish-btn", () => void this.finish());
    this.savedEl.addEventListener("change", () => {
      this.finishBtn.disabled = !this.savedEl.checked;
    });
    this.otpEl.addEventListener("sentinel-otp-submit", (e) => {
      // Not for the components around this one.
      e.stopPropagation();
      void this.confirm((e as CustomEvent<{ code: string }>).detail.code);
    });
  }

  /** From the QR code on. */
  start(phone: MfaSetupResponse, steps: NewPhoneSteps) {
    this.reset();
    this.steps = steps;
    this.finishBtn.textContent = steps.finishLabel;
    this.query<HTMLImageElement>(".qr-wrap img").src = phone.qrCodeDataUri;
    this.query(".secret").textContent = phone.secret;
    showStep(this.shadowRoot!, "qr");
  }

  /** Only the codes, for replacing old ones. */
  showCodes(codes: string[], steps: Omit<NewPhoneSteps, "confirm">) {
    this.reset();
    this.steps = steps;
    this.finishBtn.textContent = steps.finishLabel;
    this.fillCodes(codes);
  }

  /** Forgets the key and the codes. */
  reset() {
    this.steps = {};
    this.query(".qr-wrap img").removeAttribute("src");
    this.query(".secret").textContent = "";
    this.query(".codes").replaceChildren();
    this.query(".copy-btn").textContent = "Copy";
    this.savedEl.checked = false;
    this.finishBtn.disabled = true;
    this.errorEl.textContent = "";
    showStep(this.shadowRoot!, "qr");
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.shadowRoot!.querySelector<T>(selector)!;
  }

  private fillCodes(codes: string[]) {
    this.query(".codes").replaceChildren(
      ...codes.map((code) => {
        const item = document.createElement("li");
        item.textContent = code;
        return item;
      })
    );
    showStep(this.shadowRoot!, "codes");
  }

  private codesText(): string {
    return Array.from(
      this.shadowRoot!.querySelectorAll(".codes li"),
      (item) => item.textContent
    ).join("\n");
  }

  private async confirm(code: string) {
    try {
      const codes = await this.steps.confirm?.(code);
      if (codes) this.fillCodes(codes);
    } catch (err) {
      this.otpEl.showError(messageOf(err));
    } finally {
      this.otpEl.finishSubmitting();
    }
  }

  private async finish() {
    this.finishBtn.disabled = true;
    this.errorEl.textContent = "";
    try {
      await this.steps.finish?.();
      this.reset();
    } catch (err) {
      this.errorEl.textContent = messageOf(err);
      this.finishBtn.disabled = false;
    }
  }

  private async copy() {
    try {
      await navigator.clipboard.writeText(this.codesText());
      this.query(".copy-btn").textContent = "Copied";
    } catch {
      this.errorEl.textContent =
        "Couldn't copy. Select the codes and copy them yourself.";
    }
  }

  private download() {
    const text = `Recovery codes for ${location.host}\nEach one works once, in place of your phone.\n\n${this.codesText()}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }
}

defineCustomElement("sentinel-auth-new-phone", SentinelAuthNewPhoneElement);
