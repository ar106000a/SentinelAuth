if (!(await codeIsRight(user, req.body.code))) {
  await sentinel.risk.reportOutcome(checkId, "challenge_failed");
  return res.status(401).json({ error: "Wrong code" });
}
await sentinel.risk.reportOutcome(checkId, "challenge_passed");
await startSession(res, user);
