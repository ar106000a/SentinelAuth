/** What happened, for the dashboard's list and the guide in docs-site. */
export const WEBHOOK_EVENTS: Record<string, string> = {
  "user.created": "Someone signed up and confirmed their email.",
  "user.deleted": "You or the user deleted the account.",
  "user.blocked": "You blocked a user.",
  "user.unblocked": "You let a blocked user in again.",
  "user.frozen": "A user reported a change that wasn't theirs.",
  "user.password_changed": "A user changed or reset their password.",
  "sign_in.succeeded": "Someone signed in.",
  "sign_in.challenged":
    "The password was right, and we asked for a code as well.",
};
