/**
 * What suspending or closing a customer's account stops. Set on the owner page
 * (owner.service.ts); checked wherever someone signs in.
 */
import type { Tenant } from "../db/schema";
import { env } from "../config/env";
import { ForbiddenError } from "../utils/error";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Days until a closed account is deleted, and one whose email was never
 * confirmed. The privacy policy states this period: change both together.
 */
export const ACCOUNT_DELETION_DAYS = 14;

type Status = Pick<Tenant, "suspendedAt" | "closedAt">;

export const deletionDate = (closedAt: Date): Date =>
  new Date(closedAt.getTime() + ACCOUNT_DELETION_DAYS * DAY);

/** For everything the customer's app and its users ask for. */
export function assertAppIsOn({ suspendedAt, closedAt }: Status): void {
  if (!suspendedAt && !closedAt) return;
  throw new ForbiddenError(
    "Sign-in for this app is turned off. Contact the app's support.",
    "APP_SUSPENDED"
  );
}

/** For the dashboard. Only for someone who already gave the right password. */
export function assertDashboardIsOpen({ suspendedAt, closedAt }: Status): void {
  const contact = `${env.DASHBOARD_URL}/contact`;
  if (closedAt) {
    const date = deletionDate(closedAt).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    throw new ForbiddenError(
      `This account is closed and will be deleted on ${date}. If that's a mistake, contact us before then: ${contact}`,
      "ACCOUNT_CLOSED"
    );
  }
  if (suspendedAt) {
    throw new ForbiddenError(
      `This account is suspended. Contact us: ${contact}`,
      "ACCOUNT_SUSPENDED"
    );
  }
}
