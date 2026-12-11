import json
import logging
import os
import re
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger("flow_trace")
SAFE_METADATA_KEYS = {
    "method",
    "status",
    "outcome",
    "errorCode",
    "errorType",
    "modelVersion",
    "riskScore",
    "mfaRequired",
}


def trace_flow_event(
    trace_id: str,
    file: str,
    fn_or_route: str,
    direction: str,
    duration_ms: float = 0,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    safe_trace_id = (
        trace_id
        if re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", trace_id)
        else "invalid-trace-id"
    )
    safe_metadata: dict[str, str | int | float | bool] = {}
    for key, value in (metadata or {}).items():
        if key not in SAFE_METADATA_KEYS:
            continue
        if isinstance(value, str):
            safe_metadata[key] = value[:160]
        elif isinstance(value, (int, float, bool)):
            safe_metadata[key] = value

    event = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "traceId": safe_trace_id,
        "workspace": "ai",
        "file": file,
        "fnOrRoute": fn_or_route,
        "direction": direction,
        "durationMs": max(0, duration_ms),
        "metadata": safe_metadata,
    }
    if os.getenv("SENTINEL_FLOW_TRACE") == "1":
        logger.info(json.dumps(event, separators=(",", ":")))
    return event