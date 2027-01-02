import { SentinelAuth, WebhookSignatureError } from "@sentinelauth/node";
import express from "express";
import { createProfile, saveEventId } from "./your-database.js";

const sentinel = new SentinelAuth(); // reads SENTINEL_WEBHOOK_SECRET
const app = express();

app.post(
  "/webhooks/sentinel",
  express.raw({ type: "application/json" }), // not express.json()
  async (req, res) => {
    let event;
    try {
      event = sentinel.webhooks.verify(req.body, req.headers);
    } catch (error) {
      if (!(error instanceof WebhookSignatureError)) throw error;
      return res.sendStatus(400);
    }

    // The same event can come twice. Do nothing the second time.
    const isNew = await saveEventId(event.id);
    if (isNew && event.type === "user.created") {
      await createProfile(event.data.userId, event.data.email);
    }
    res.sendStatus(204);
  }
);

app.listen(3000);
