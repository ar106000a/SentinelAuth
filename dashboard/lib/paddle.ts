import type { CheckoutConfig } from "@/lib/api";

interface PaddleJs {
  Environment: { set(environment: "sandbox"): void };
  Initialize(options: {
    token: string;
    eventCallback?: (event: { name?: string }) => void;
  }): void;
  Checkout: {
    open(options: {
      transactionId: string;
      settings?: { theme?: "dark" | "light" };
    }): void;
  };
}

declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

const SCRIPT_URL = "https://cdn.paddle.com/paddle/v2/paddle.js";
let ready: Promise<PaddleJs> | null = null;
let onCompleted: (() => void) | undefined;

/**
 * Loads Paddle's checkout script on first use, so no other page contacts
 * Paddle. On a page opened with ?_ptxn=…, Paddle opens that checkout itself.
 */
export function loadPaddle(
  config: CheckoutConfig,
  completed?: () => void
): Promise<PaddleJs> {
  onCompleted = completed;
  ready ??= new Promise<PaddleJs>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.onload = () => {
      const paddle = window.Paddle;
      if (!paddle) return reject(new Error("Paddle didn't load"));
      if (config.environment === "sandbox") paddle.Environment.set("sandbox");
      paddle.Initialize({
        token: config.clientToken,
        eventCallback: (event) => {
          if (event.name === "checkout.completed") onCompleted?.();
        },
      });
      resolve(paddle);
    };
    script.onerror = () => reject(new Error("Paddle didn't load"));
    document.head.appendChild(script);
  }).catch((err) => {
    ready = null; // let the next click try again
    throw err;
  });
  return ready;
}
