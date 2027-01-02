import re
from typing import Annotated
from uuid import uuid4

from fastapi import Cookie, FastAPI, Form, HTTPException, Request, Response
from sentinelauth import SentinelAuth

from your_login import find_user, password_is_right, start_session

app = FastAPI()
sentinel = SentinelAuth()  # reads SENTINEL_SECRET_KEY


@app.post("/login")
def login(
    request: Request,
    response: Response,
    email: Annotated[str, Form()],
    password: Annotated[str, Form()],
    device_id: Annotated[str, Cookie()] = "",
):
    user = find_user(email)
    if not user or not password_is_right(user, password):
        if user:
            sentinel.risk.report_failure(user.id)
        raise HTTPException(401, "Wrong email or password")

    # The same browser keeps the same ID. Replace anything you didn't make.
    if not re.fullmatch(r"[0-9a-f-]{36}", device_id):
        device_id = str(uuid4())
    response.set_cookie(
        "device_id",
        device_id,
        max_age=400 * 24 * 60 * 60,
        httponly=True,
        secure=True,
        samesite="lax",
    )

    sentinel.risk.check(
        user_id=user.id,
        device_id=device_id,
        ip=request.client.host,
        user_agent=request.headers.get("user-agent"),
        completed=True,
    )

    start_session(response, user)
    return {"ok": True}
