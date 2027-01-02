import { randomUUID } from "node:crypto";
import { sentinel } from "./sentinel.js";

app.post("/login", async (req, res) => {
  const user = await findUser(req.body.email);
  if (!user || !(await passwordIsRight(user, req.body.password))) {
    if (user) await sentinel.risk.reportFailure(user.id);
    return res.status(401).json({ error: "Wrong email or password" });
  }

  // The same browser keeps the same ID. Replace anything you didn't make.
  let deviceId = req.cookies.device_id;
  if (!/^[0-9a-f-]{36}$/.test(deviceId)) deviceId = randomUUID();
  res.cookie("device_id", deviceId, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 400 * 24 * 60 * 60 * 1000,
  });

  await sentinel.risk.check({
    userId: user.id,
    deviceId,
    ip: req.ip,
    userAgent: req.get("user-agent"),
    completed: true,
  });

  await startSession(res, user);
  res.json({ ok: true });
});
