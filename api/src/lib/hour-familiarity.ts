/**
 * How usual the current hour is for this user, in [0, 1], from their
 * 24-slot login-hour profile (login counts per UTC hour).
 *
 * - Relative to the user's own busiest hour, so someone who logs in at many
 *   different times isn't penalised: their usual hours still score near 1.
 *   (A plain share of all logins rarely exceeds 0.3 and made every login
 *   look unusual to the model.)
 * - Smoothed over the neighbouring hours: 9:55 and 10:05 are the same habit.
 * - Blended toward 0.5 ("don't know") until the user has ~10 logins.
 * - Because it is relative to the user, the UTC time zone doesn't matter.
 *
 * Must match the semantics the AI engine was trained on
 * (ai/model/dataset.py: _familiarity).
 */
export const HOUR_FAMILIARITY_COLD_START = 0.5;
const CONFIDENT_AFTER_LOGINS = 10;

export function computeHourFamiliarity(
  profile: number[] | null | undefined,
  hour: number
): number {
  if (!Array.isArray(profile) || profile.length !== 24) {
    return HOUR_FAMILIARITY_COLD_START;
  }
  const counts = profile.map((c) =>
    typeof c === "number" && Number.isFinite(c) && c > 0 ? c : 0
  );
  const total = counts.reduce((sum, c) => sum + c, 0);
  if (total === 0) return HOUR_FAMILIARITY_COLD_START;

  const smoothed = (h: number) =>
    counts[h] + 0.5 * (counts[(h + 23) % 24] + counts[(h + 1) % 24]);
  let peak = 0;
  for (let h = 0; h < 24; h++) peak = Math.max(peak, smoothed(h));

  const familiarity = smoothed(((hour % 24) + 24) % 24) / peak;
  const confidence = Math.min(1, total / CONFIDENT_AFTER_LOGINS);
  const score =
    confidence * familiarity + (1 - confidence) * HOUR_FAMILIARITY_COLD_START;
  return Math.round(score * 1000) / 1000;
}
