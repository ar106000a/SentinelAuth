from fastapi import FastAPI, HTTPException, Request
from sentinelauth import SentinelAuth, WebhookSignatureError

from your_database import create_profile, save_event_id

app = FastAPI()
sentinel = SentinelAuth()  # reads SENTINEL_WEBHOOK_SECRET


@app.post("/webhooks/sentinel", status_code=204)
async def webhook(request: Request):
    try:
        event = sentinel.webhooks.verify(await request.body(), request.headers)
    except WebhookSignatureError:
        raise HTTPException(400)

    # The same event can come twice. Do nothing the second time.
    is_new = await save_event_id(event.id)
    if is_new and event.type == "user.created":
        await create_profile(event.data["userId"], event.data["email"])
