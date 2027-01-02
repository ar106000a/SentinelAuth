import os

import httpx

api = httpx.Client(
    base_url="https://api.sentinelauth.org",
    headers={"Authorization": f"Bearer {os.environ['SENTINEL_SECRET_KEY']}"},
    timeout=2,
)


def check_sign_in(user_id: str, device_id: str, ip: str) -> dict | None:
    """None when the check fails: your sign-in goes on without it."""
    try:
        answer = api.post(
            "/api/risk/checks",
            json={"userId": user_id, "deviceId": device_id, "ip": ip},
        )
        answer.raise_for_status()
        return answer.json()["data"]
    except httpx.HTTPError as error:
        print("Risk check failed:", error)
        return None


def report_outcome(check_id: str, outcome: str) -> None:
    try:
        api.post(
            f"/api/risk/checks/{check_id}/outcome", json={"outcome": outcome}
        ).raise_for_status()
    except httpx.HTTPError as error:
        print("Outcome not reported:", error)
