import { defineCustomElement, HTMLElementBase } from "./platform.js";
import type { SentinelAuth } from "../index.js";
import type { LoginResponse } from "@sentinelauth/types";

const TEMPLATE = /* html */ `
<style>
  :host {
    display: block;
    font-family: var(--sentinel-font-family, system-ui, -apple-system, sans-serif);
    --_primary: var(--sentinel-primary-color, #2563eb);
    --_primary-hover: var(--sentinel-primary-hover-color, #1d4ed8);
    --_error: var(--sentinel-error-color, #dc2626);
    --_text: var(--sentinel-text-color, #1f2937);
    --_border: var(--sentinel-border-color, #d1d5db);
    --_bg: var(--sentinel-background-color, #ffffff);
    --_radius: var(--sentinel-border-radius, 8px);
    --_spacing: var(--sentinel-spacing, 1rem);
  }

  form {
    display: flex;
    flex-direction: column;
    gap: var(--_spacing);
    background: var(--_bg);
    padding: var(--sentinel-padding, 1.5rem);
    border-radius: var(--_radius);
    max-width: var(--sentinel-max-width, 360px);
  }

  label {
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--_text);
    margin-bottom: 0.25rem;
    display: block;
  }

  input {
    width: 100%;
    box-sizing: border-box;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    font-size: 1rem;
    color: var(--_text);
    background: var(--sentinel-input-background, #ffffff);
  }

  input:focus {
    outline: none;
    border-color: var(--_primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--_primary) 20%, transparent);
  }

  button {
    background: var(--_primary);
    color: var(--sentinel-button-text-color, #ffffff);
    border: none;
    padding: 0.625rem 1rem;
    border-radius: var(--_radius);
    font-size: 1rem;
    font-weight: 500;
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    background: var(--_primary-hover);
  }

  button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .error {
    color: var(--_error);
    font-size: 0.875rem;
    min-height: 1.25rem;
  }

  .field {
    display: flex;
    flex-direction: column;
  }

  .google {
    display: none;
    flex-direction: column;
    gap: var(--_spacing);
  }

  .google.visible {
    display: flex;
  }

  .google-button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    background: var(--sentinel-input-background, #ffffff);
    color: var(--_text);
    border: 1px solid var(--_border);
  }

  .google-button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--_text) 5%, var(--sentinel-input-background, #ffffff));
  }

  .google-button svg {
    width: 18px;
    height: 18px;
    flex: none;
  }

  .divider {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    color: color-mix(in srgb, var(--_text) 60%, transparent);
    font-size: 0.8125rem;
  }

  .divider::before,
  .divider::after {
    content: "";
    flex: 1;
    border-top: 1px solid var(--_border);
  }

  .forgot-password-link {
    align-self: flex-start;
    background: none;
    border: none;
    color: var(--_primary);
    font-size: 0.8125rem;
    cursor: pointer;
    padding: 0;
    text-align: left;
    text-decoration: underline;
  }

  /* A text link: only the text changes, not the button-style fill above. */
  .forgot-password-link:hover:not(:disabled) {
    background: none;
    color: var(--_primary-hover);
  }
</style>

<form>
  <div class="google" part="google">
    <button type="button" class="google-button" part="google-button">
      <svg viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>
      <span>Continue with Google</span>
    </button>
    <div class="divider">or</div>
  </div>
  <div class="field">
    <label for="email">Email</label>
    <input type="email" id="email" name="email" required autocomplete="email" />
  </div>
  <div class="field">
    <label for="password">Password</label>
    <input type="password" id="password" name="password" required autocomplete="current-password" />
  </div>
  <div class="error" role="alert"></div>
  <button type="submit">Sign in</button>
  <button type="button" class="forgot-password-link">Forgot password?</button>
</form>
`;

export class SentinelAuthLoginElement extends HTMLElementBase {
  private sdk: SentinelAuth | null = null;
  private form: HTMLFormElement;
  private errorEl: HTMLElement;
  private submitBtn: HTMLButtonElement;
  private googleSection: HTMLElement;
  private googleBtn: HTMLButtonElement;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = TEMPLATE;

    this.form = shadow.querySelector("form")!;
    this.errorEl = shadow.querySelector(".error")!;
    this.submitBtn = shadow.querySelector('button[type="submit"]')!;
    this.googleSection = shadow.querySelector(".google")!;
    this.googleBtn = shadow.querySelector(".google-button")!;
    this.googleBtn.addEventListener("click", this.handleGoogle);
    const forgotBtn = shadow.querySelector(".forgot-password-link")!;

    this.form.addEventListener("submit", this.handleSubmit);
    forgotBtn.addEventListener("click", () => {
      this.dispatchEvent(
        new CustomEvent("sentinel-forgot-password-requested", {
          bubbles: true,
          composed: true,
        })
      );
    });
  }

  /**
   * Must be called before the component is used — connects the
   * component to an SDK instance. Not done via attribute because
   * the SDK instance carries live config (apiUrl, publicKey), not
   * a serializable string.
   */
  setSdk(sdk: SentinelAuth) {
    this.sdk = sdk;
    // Show "Continue with Google" only when the app has it turned on.
    void sdk
      .getSignInProviders()
      .then((p) => this.googleSection.classList.toggle("visible", p.google))
      .catch(() => {
        // Without the answer, keep the button hidden; passwords still work.
      });
    // Back from Google: finish the sign-in like a password login.
    if (sdk.hasOAuthCallback()) {
      this.setBusy(true, "Finishing Google sign-in...");
      sdk
        .handleOAuthCallback()
        .then((result) => {
          if (result) this.emitSuccess(result);
        })
        .catch((err) => this.emitError(err, "Google sign-in failed"))
        .finally(() => this.setBusy(false));
    }
  }

  private handleGoogle = async () => {
    this.errorEl.textContent = "";
    if (!this.sdk) {
      this.errorEl.textContent =
        "SentinelAuth SDK not connected to this component.";
      return;
    }
    this.setBusy(true);
    try {
      await this.sdk.signInWithGoogle();
      // The page navigates away to Google.
    } catch (err) {
      this.emitError(err, "Google sign-in failed");
      this.setBusy(false);
    }
  };

  private setBusy(busy: boolean, label = "Signing in...") {
    this.submitBtn.disabled = busy;
    this.googleBtn.disabled = busy;
    this.submitBtn.textContent = busy ? label : "Sign in";
  }

  private emitSuccess(result: LoginResponse) {
    this.dispatchEvent(
      new CustomEvent<LoginResponse>("sentinel-login-success", {
        detail: result,
        bubbles: true,
        composed: true, // crosses the shadow boundary — tenant page can listen
      })
    );
  }

  private emitError(err: unknown, fallback: string) {
    const message = err instanceof Error ? err.message : fallback;
    this.errorEl.textContent = message;
    this.dispatchEvent(
      new CustomEvent("sentinel-login-error", {
        detail: { message },
        bubbles: true,
        composed: true,
      })
    );
  }

  /** The password as typed, for the step that confirms the email. */
  get password(): string {
    return new FormData(this.form).get("password") as string;
  }

  private handleSubmit = (e: Event) => {
    e.preventDefault();
    void this.submit();
  };

  showError(message: string) {
    this.errorEl.textContent = message;
  }

  /** Signs in with the email and password in the form. */
  async submit() {
    this.errorEl.textContent = "";

    if (!this.sdk) {
      this.errorEl.textContent =
        "SentinelAuth SDK not connected to this component.";
      return;
    }

    const formData = new FormData(this.form);
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;

    this.setBusy(true);
    try {
      this.emitSuccess(await this.sdk.login(email, password));
    } catch (err) {
      if (!this.offerEmailStep(err, email)) this.emitError(err, "Login failed");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Tells the page that the email must be confirmed first; the API has just
   * sent a code. A listener that takes over calls preventDefault(), as
   * <sentinel-auth-flow> does. Otherwise the message shows as an error.
   */
  private offerEmailStep(err: unknown, email: string): boolean {
    if ((err as { code?: string })?.code !== "EMAIL_NOT_VERIFIED") return false;
    return !this.dispatchEvent(
      new CustomEvent<{ email: string; message: string }>(
        "sentinel-email-not-verified",
        {
          detail: { email, message: (err as Error).message },
          bubbles: true,
          composed: true,
          cancelable: true,
        }
      )
    );
  }
}

defineCustomElement("sentinel-auth-login", SentinelAuthLoginElement);
