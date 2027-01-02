import os

import jwt

jwks = jwt.PyJWKClient(os.environ["SENTINEL_JWKS_URL"])


def read_token(authorization: str | None) -> dict | None:
    """The claims of an `Authorization: Bearer …` header, or None."""
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        return None
    try:
        key = jwks.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            issuer="sentinelauth",
            options={"require": ["sub", "exp"]},
        )
    except jwt.PyJWKClientConnectionError:
        raise  # our keys couldn't be loaded, which says nothing about the token
    except jwt.PyJWTError:
        return None
