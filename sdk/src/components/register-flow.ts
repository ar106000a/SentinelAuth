import { defineCustomElement, HTMLElementBase } from "./platform.js";
import type { SentinelAuth } from "../index.js";
import type { UserVerifyEmailResponse } from "@sentinelauth/types";
import "./register-form.js";
import "./verify-email.js";
import type { SentinelAuthRegisterElement } from "./register-form.js";
import type { SentinelAuthVerifyEmailElement } from "./verify-email.js";

const TEMPLATE = /* html */ `
<style>
  :host { display: block; }
  .step { display: none; }
  .step.active { display: block; }
</style>

<div class="step register-step active">
  <sentinel-auth-register></sentinel-auth-register>
</div>
<div class="step verify-step">
  <sentinel-auth-verify-email></sentinel-auth-verify-email>
</div>
`;

export class SentinelAuthRegisterFlowElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private registerStep: HTMLElement;
  private verifyStep: HTMLElement;
  private registerEl: SentinelAuthRegisterElement;
  private verifyEl: SentinelAuthVerifyEmailElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;

    this.registerStep = shadow.querySelector(".register-step")!;
    this.verifyStep = shadow.querySelector(".verify-step")!;
    this.registerEl = shadow.querySelector("sentinel-auth-register")!;
    this.verifyEl = shadow.querySelector("sentinel-auth-verify-email")!;

    this.registerEl.addEventListener(
      "sentinel-register-success",
      this.handleRegisterSuccess as EventListener
    );
    this.verifyEl.addEventListener(
      "sentinel-email-verified",
      this.handleVerified as EventListener
    );
  }

  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    this.registerEl.setSdk(sdk);
  }

  private handleRegisterSuccess = (e: CustomEvent<{ email: string }>) => {
    if (!this.sdk) return;
    this.verifyEl.start({
      sdk: this.sdk,
      email: e.detail.email,
      password: this.registerEl.password,
      from: "sign-up",
    });
    this.showStep("verify");
  };

  private handleVerified = (
    e: CustomEvent<{ email: string; response: UserVerifyEmailResponse }>
  ) => {
    this.dispatchEvent(
      new CustomEvent<{ email: string; response: UserVerifyEmailResponse }>(
        "sentinel-register-complete",
        { detail: e.detail, bubbles: true, composed: true }
      )
    );
  };

  private showStep(step: "register" | "verify") {
    this.registerStep.classList.toggle("active", step === "register");
    this.verifyStep.classList.toggle("active", step === "verify");
    if (step === "verify") this.verifyEl.focusCode();
  }

  reset() {
    this.verifyEl.clear();
    this.showStep("register");
  }
}

defineCustomElement(
  "sentinel-auth-register-flow",
  SentinelAuthRegisterFlowElement
);
