import { API_URL } from "@/lib/quickstart-files";

/**
 * The code that the risk check guide and the dashboard ask people to copy.
 * Run it as it is printed when you change any of it.
 */
export const RISK_CURL = `
curl ${API_URL}/api/risk/checks \\
  -H "Authorization: Bearer $SENTINEL_SECRET_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "userId": "42",
    "deviceId": "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11",
    "ip": "81.2.69.142",
    "completed": true
  }'
`;

export const RISK_ANSWER = `
{
  "success": true,
  "data": {
    "id": "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55",
    "score": null,
    "status": "no_history",
    "signals": [],
    "history": "none",
    "missing": [],
    "modelVersion": null
  },
  "timestamp": "2027-01-20T09:00:00.000Z"
}
`;

export const RISK_NODE = {
  "risk.js": `
const API = "${API_URL}/api/risk";

// Never throws: when the check fails, your sign-in goes on without it.
async function call(path, body) {
  try {
    const res = await fetch(API + path, {
      method: "POST",
      headers: {
        Authorization: \`Bearer \${process.env.SENTINEL_SECRET_KEY}\`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(\`\${res.status} \${await res.text()}\`);
    return res.status === 204 ? null : (await res.json()).data;
  } catch (err) {
    console.error("Risk check failed:", err.message);
    return null;
  }
}

export const checkSignIn = (signIn) => call("/checks", signIn);
export const reportFailure = (userId) => call("/failures", { userId });
export const reportOutcome = (checkId, outcome) =>
  call(\`/checks/\${checkId}/outcome\`, { outcome });
export const deleteRiskData = (userId) => call("/users/delete", { userId });
`,

  "login.js": `
import { randomUUID } from "node:crypto";
import { checkSignIn, reportFailure } from "./risk.js";

app.post("/login", async (req, res) => {
  const user = await findUser(req.body.email);
  if (!user || !(await passwordIsRight(user, req.body.password))) {
    if (user) await reportFailure(user.id);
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

  await checkSignIn({
    userId: user.id,
    deviceId,
    ip: req.ip,
    userAgent: req.get("user-agent"),
    completed: true,
  });

  await startSession(res, user);
  res.json({ ok: true });
});
`,

  "login-with-code.js": `
// Instead of the check above: leave out completed, and look at the answer.
const risk = await checkSignIn({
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

if (risk?.id) await reportOutcome(risk.id, "completed");
await startSession(res, user);
`,

  "verify-code.js": `
if (!(await codeIsRight(user, req.body.code))) {
  await reportOutcome(checkId, "challenge_failed");
  return res.status(401).json({ error: "Wrong code" });
}
await reportOutcome(checkId, "challenge_passed");
await startSession(res, user);
`,
} as const;
