from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException

from sentinel_auth import read_token

app = FastAPI()


def current_user(authorization: Annotated[str | None, Header()] = None) -> dict:
    claims = read_token(authorization)
    if claims is None:
        raise HTTPException(401, "Sign in first")
    return claims


@app.get("/me")
def me(user: Annotated[dict, Depends(current_user)]):
    return {"id": user["sub"], "email": user["email"]}
