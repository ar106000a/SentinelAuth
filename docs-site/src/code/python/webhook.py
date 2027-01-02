import os

from fastapi import FastAPI, HTTPException, Request
from standardwebhooks import Webhook, WebhookVerificationError

app = FastAPI()
webhook = Webhook(os.environ["SENTINEL_WEBHOOK_SECRET"])


@app.post("/webhooks/sentinel", status_code=204)
async def sentinel(request: Request):
    try:
        event = webhook.verify(await request.body(), dict(request.headers))
    except WebhookVerificationError:
        raise HTTPException(400)
    if event["type"] == "user.created":
        print("New user", event["data"]["email"])
