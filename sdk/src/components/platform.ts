const HTMLElementBaseImplementation =
  typeof HTMLElement === "undefined" ? class {} : HTMLElement;

export const HTMLElementBase =
  HTMLElementBaseImplementation as typeof HTMLElement;

export function defineCustomElement(
  name: string,
  element: CustomElementConstructor
): void {
  if (typeof customElements !== "undefined" && !customElements.get(name)) {
    customElements.define(name, element);
  }
}
