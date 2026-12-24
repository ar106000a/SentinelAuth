/** The look shared by the two-factor components. */
export const MFA_STYLES = /* css */ `
  :host {
    display: block;
    font-family: var(--sentinel-font-family, system-ui, -apple-system, sans-serif);
    color: var(--sentinel-text-color, #1f2937);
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

  [hidden] { display: none !important; }

  .container {
    display: flex;
    flex-direction: column;
    gap: var(--_spacing);
    background: var(--_bg);
    padding: var(--sentinel-padding, 1.5rem);
    border-radius: var(--_radius);
    max-width: var(--sentinel-max-width, 360px);
  }

  .step { display: none; }
  .step.active { display: flex; flex-direction: column; gap: var(--_spacing); }

  p { font-size: 0.875rem; color: var(--_muted); margin: 0; }
  p.strong { color: var(--_text); font-weight: 500; font-size: 1rem; }

  label { font-size: 0.875rem; font-weight: 500; color: var(--_text); }
  .field { display: flex; flex-direction: column; gap: 0.25rem; }

  input[type="text"], input[type="password"] {
    width: 100%;
    box-sizing: border-box;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    font-size: 1rem;
    font-family: inherit;
    color: var(--_text);
    background: var(--sentinel-input-background, #ffffff);
  }
  input.invalid { border-color: var(--_error); }
  input:focus {
    outline: none;
    border-color: var(--_primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--_primary) 20%, transparent);
  }

  button {
    font: inherit;
    font-size: 1rem;
    font-weight: 500;
    padding: 0.625rem 1rem;
    border-radius: var(--_radius);
    border: 1px solid var(--_border);
    background: transparent;
    color: var(--_text);
    cursor: pointer;
  }
  button.primary {
    border-color: transparent;
    background: var(--_primary);
    color: var(--sentinel-button-text-color, #ffffff);
  }
  button.primary:hover:not(:disabled) { background: var(--_primary-hover); }
  button.link {
    align-self: flex-start;
    padding: 0;
    border: none;
    font-size: 0.875rem;
    color: var(--_primary);
    text-decoration: underline;
  }
  button:disabled { opacity: 0.6; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--_primary); outline-offset: 2px; }

  .row { display: flex; gap: 0.5rem; }
  .row > button { flex: 1; font-size: 0.875rem; }

  .error { color: var(--_error); font-size: 0.875rem; }
  .error:empty { display: none; }
`;

/** Shows the step of that name and hides the others. */
export function showStep(root: ShadowRoot, name: string): void {
  root.querySelectorAll<HTMLElement>(".step").forEach((step) => {
    step.classList.toggle("active", step.dataset.step === name);
  });
}

/** What to tell the person. */
export const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : "Something went wrong. Try again.";
