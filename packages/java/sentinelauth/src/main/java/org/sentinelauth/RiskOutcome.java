package org.sentinelauth;

/** How a sign-in ended. */
public enum RiskOutcome {
    /** They got in and you didn't ask for anything. */
    COMPLETED,
    /** They passed your code, or said that it was them. */
    CHALLENGE_PASSED,
    /** They didn't pass it. */
    CHALLENGE_FAILED,
    /** It wasn't the user. */
    ACCOUNT_TAKEOVER
}
