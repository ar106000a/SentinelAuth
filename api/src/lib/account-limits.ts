/**
 * Limits on one account, wherever the requests come from. The limits per
 * address (rate-limiter.ts, credential-stuffing.ts) don't stop someone who
 * keeps changing address. These do: they keep people from trying passwords
 * until one fits, and from trying codes or flooding the owner's inbox once
 * they know the password.
 *
 * Someone can also use the limits up to keep the owner out. A new password
 * ends that at once: see resetAccountLimits() and resetLoginLimits().
 */
import { AppError, AuthenticationError, RateLimitError } from "../utils/error";
import { giveBack, limit, type Layer } from "./rate-limiter";
import { redis } from "./redis";

export interface Account {
  tenantId: string;
  /** Null: the customer's own dashboard login. */
  userId: string | null;
}

/** One string per account: for limits, hashes and used codes. */
export const accountKey = ({ tenantId, userId }: Account): string =>
  `${tenantId}:${userId ?? "dashboard"}`;

/**
 * What someone types to sign in. There may be no such account: if only real
 * ones had limits, those would show which emails have an account.
 */
export interface Login {
  /** The app's tenant ID, or "dashboard" for our own customers. */
  to: string;
  email: string;
}

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

function layers(
  name: string,
  who: string,
  max: { atOnce: number; perHour: number; perDay: number }
): Layer[] {
  const key = (per: string) => `ratelimit:account:${name}-${per}:${who}`;
  return [
    { key: key("hour"), cap: max.atOnce, refill: max.perHour / HOUR },
    { key: key("day"), cap: max.perDay, refill: max.perDay / DAY },
  ];
}

// 30 guesses a day, three codes right at any time: about 1 in 30 for someone
// who keeps at it for a whole year.
const wrongAnswers = (account: Account) =>
  layers("wrong-answers", accountKey(account), {
    atOnce: 10,
    perHour: 10,
    perDay: 30,
  });

const signInCodes = (account: Account) =>
  layers("sign-in-codes", accountKey(account), {
    atOnce: 5,
    perHour: 10,
    perDay: 30,
  });

// More than for codes: a password is harder to guess, and here anyone can use
// the limit up, not just someone who knows the password. From one address that
// takes most of a day, since it gets blocked after 20.
const wrongPasswords = ({ to, email }: Login) =>
  layers("wrong-passwords", `${to}:${email}`, {
    atOnce: 100,
    perHour: 50,
    perDay: 300,
  });

// The last addresses from which someone gave the right password.
const knownAddresses = ({ to, email }: Login) =>
  `known-addresses:${to}:${email}`;
const MAX_KNOWN_ADDRESSES = 20;
const KNOWN_FOR_SECONDS = 90 * DAY;

/**
 * Runs `check`, which throws when the code or password someone typed to prove
 * the account is theirs is wrong. After too many wrong ones it isn't run at
 * all until the wait is over, not even for the right answer.
 */
export const limitWrongAnswers = <T>(
  account: Account,
  check: () => Promise<T>
): Promise<T> => limitWrong(wrongAnswers(account), check);

/**
 * The same for `signIn`, which throws when the password is wrong. Someone at an
 * address (`source`, null when unknown) that gave the right password before is
 * let through: the owner may be there, and the guesses come from elsewhere.
 */
export async function limitWrongPasswords<T>(
  login: Login,
  source: string | null,
  signIn: () => Promise<T>
): Promise<T> {
  if (source === null) return limitWrong(wrongPasswords(login), signIn);

  const known = knownAddresses(login);
  const result =
    (await redis.zscore(known, source)) === null
      ? await limitWrong(wrongPasswords(login), signIn)
      : await signIn();
  const now = Date.now();
  await redis
    .multi()
    .zadd(known, now, source)
    .zremrangebyscore(known, 0, now - KNOWN_FOR_SECONDS * 1000)
    .zremrangebyrank(known, 0, -MAX_KNOWN_ADDRESSES - 1)
    .expire(known, KNOWN_FOR_SECONDS)
    .exec();
  return result;
}

async function limitWrong<T>(
  taken: Layer[],
  check: () => Promise<T>
): Promise<T> {
  // Taken before the check, so guesses sent at the same moment all count.
  const { allowed, resetInSeconds } = await limit(taken);
  if (!allowed) {
    throw new RateLimitError(
      resetInSeconds,
      "Too many wrong attempts",
      "If that wasn't you, reset your password."
    );
  }
  let result: T;
  try {
    result = await check();
  } catch (error) {
    // Anything else that goes wrong says nothing about the answer.
    if (!(error instanceof AuthenticationError)) await giveBack(taken);
    throw error;
  }
  await giveBack(taken);
  return result;
}

const tooManyCodes = (seconds: number) =>
  new RateLimitError(seconds, "We already emailed you several codes");

/** Takes one of the sign-in codes that may be emailed to an account. */
export async function takeSignInCode(account: Account): Promise<void> {
  const { allowed, resetInSeconds } = await limit(signInCodes(account));
  if (!allowed) throw tooManyCodes(resetInSeconds);
}

// Every code of a sign-in works until it expires, so that one that arrives late
// is still good. With two more, three are right at any time: as many as for an
// authenticator app.
const moreCodes = (challengeId: string): Layer => ({
  key: `ratelimit:more-codes:${challengeId}`,
  cap: 2,
  refill: 2 / DAY,
});

/**
 * Takes one of the two more codes that may be emailed for a sign-in, and runs
 * `send`. It isn't used up if sending fails.
 */
export async function withAnotherCode(
  account: Account,
  challengeId: string,
  send: () => Promise<void>
): Promise<void> {
  const taken = [moreCodes(challengeId), ...signInCodes(account)];
  const { allowed, failedIndex, resetInSeconds } = await limit(taken);
  if (!allowed) {
    if (failedIndex !== 0) throw tooManyCodes(resetInSeconds);
    throw new AppError(
      "We already sent you three codes for this sign-in. Enter the last one, or sign in again.",
      429,
      "RATE_LIMITED"
    );
  }
  try {
    await send();
  } catch (error) {
    await giveBack(taken);
    throw error;
  }
}

/** For an account that got a new password: old guesses don't count any more. */
export async function resetAccountLimits(account: Account): Promise<void> {
  await redis.del(
    [...wrongAnswers(account), ...signInCodes(account)].map(({ key }) => key)
  );
}

/** The same for a login, which also forgets the addresses it knew. */
export async function resetLoginLimits(login: Login): Promise<void> {
  await redis.del(
    knownAddresses(login),
    ...wrongPasswords(login).map(({ key }) => key)
  );
}
