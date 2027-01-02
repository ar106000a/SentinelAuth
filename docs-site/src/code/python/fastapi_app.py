from typing import Annotated

from fastapi import Depends, FastAPI
from sentinelauth import SentinelAuth, Session
from sentinelauth.fastapi import require_auth

app = FastAPI()
sentinel = SentinelAuth()  # one for the whole server
CurrentSession = Annotated[Session, Depends(require_auth(sentinel))]


@app.get("/me")
def me(auth: CurrentSession):
    return {"id": auth.user.id, "email": auth.user.email}
