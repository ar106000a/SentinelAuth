import { requireAuth } from "@sentinelauth/node/express";
import express from "express";
import { sentinel } from "./sentinel.js";

const app = express();

app.get("/me", requireAuth(sentinel), (req, res) => {
  res.json({ id: req.auth.user.id, email: req.auth.user.email });
});

app.listen(3000);
