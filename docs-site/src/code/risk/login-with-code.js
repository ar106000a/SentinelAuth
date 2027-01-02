// Instead of the check above: leave out completed, and look at the answer.
const risk = await sentinel.risk.check({
  userId: user.id,
  deviceId,
  ip: req.ip,
  userAgent: req.get("user-agent"),
});

const guessed =
  risk?.signals.includes("new_device") &&
  risk.signals.includes("failed_attempts");
if (guessed || risk?.score >= 0.7) {
  await emailCode(user, risk.id); // keep the ID for when the code comes back
  return res.json({ codeRequired: true });
}

await sentinel.risk.reportOutcome(risk?.id, "completed");
await startSession(res, user);
