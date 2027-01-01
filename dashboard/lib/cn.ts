import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * Our own sizes from app/globals.css. Without this list tailwind-merge takes
 * `text-body` for a colour and drops it next to `text-[var(--color-…)]`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        "text-display-xl",
        "text-display-lg",
        "text-display-md",
        "text-title",
        "text-heading",
        "text-body",
        "text-caption",
      ],
    },
  },
});

/**
 * Merge Tailwind class lists safely — later classes win over earlier
 * conflicting ones instead of just concatenating (e.g. variant classes
 * overriding a default padding).
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
