from pydantic import BaseModel, Field
from typing import Optional
import numpy as np


# ── Input schema ──────────────────────────────────────────────────────────────

class LoginFeatures(BaseModel):
    """
    Feature vector for a single login attempt.
    Sent by Core API, validated here before inference.
    """

    # Request metadata
    ip_address: str = Field(..., description="Client IP address")
    user_agent: str = Field(default="unknown", description="Browser user agent string")
    fingerprint: Optional[str] = Field(default=None, description="Device fingerprint hash")

    # Temporal features
    login_hour: int = Field(
        ..., ge=0, le=23, description="Hour of login attempt in UTC (0-23)"
    )
    hour_frequency_score: float = Field(
        default=0.5,
        ge=0.0,
        le=1.0,
        description=(
            "How familiar this hour is for this user, relative to their own "
            "busiest hour (smoothed over neighbouring hours). "
            "1.0 = their usual time, 0.0 = never seen. "
            "0.5 = cold start / no history; few logins are blended toward 0.5."
        ),
    )

    # Geolocation features (Phase 3 week 11 — GeoIP lookup)
    geo_lat: Optional[float] = Field(default=None, description="Latitude of login location")
    geo_lng: Optional[float] = Field(default=None, description="Longitude of login location")
    geo_velocity_kmh: float = Field(
        default=0.0,
        ge=0.0,
        description=(
            "Speed in km/h required to travel from last login location to current. "
            "0.0 = same location or no prior location. "
            "Values above ~900 suggest impossible travel."
        ),
    )

    # Device features
    is_new_device: int = Field(
        default=0,
        ge=0,
        le=1,
        description="1 if this device fingerprint has never been seen for this user",
    )

    # Threat signals
    velocity_anomaly: int = Field(
        default=0,
        ge=0,
        le=1,
        description="1 if login velocity anomaly detected for this user account",
    )
    recent_failed_attempts: int = Field(
        default=0,
        ge=0,
        description="Failed password attempts on this account in the last hour",
    )

    # Account history
    days_since_last_login: Optional[float] = Field(
        default=None,
        ge=0.0,
        description="Days since the previous successful login. null = first login",
    )

    class Config:
        json_schema_extra = {
            "example": {
                "ip_address": "203.0.113.42",
                "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "fingerprint": "abc123hash",
                "login_hour": 14,
                "hour_frequency_score": 0.8,
                "geo_lat": 33.6844,
                "geo_lng": 73.0479,
                "geo_velocity_kmh": 0.0,
                "is_new_device": 0,
                "velocity_anomaly": 0,
                "recent_failed_attempts": 0,
                "days_since_last_login": 1.5,
            }
        }


# ── Output schema ─────────────────────────────────────────────────────────────

class InferenceResult(BaseModel):
    risk_score: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Risk score for this login attempt. 0.0 = low risk, 1.0 = high risk.",
    )
    model_version: str = Field(
        default="placeholder",
        description="Version identifier of the model used for inference.",
    )


# ── Feature engineering ───────────────────────────────────────────────────────

# Model input columns, in order. Shared by training (model/dataset.py) and
# inference (main.py) so the two can never drift apart.
#
# The raw UTC login hour is deliberately NOT a model input: users live in
# different time zones, so "3am UTC" says nothing on its own. What matters
# is whether the hour is unusual *for this user*, which hour_familiarity
# captures (the API computes it from the user's own login-hour profile).
FEATURE_NAMES = [
    "hour_familiarity",
    "geo_velocity_normalized",
    "is_new_device",
    "velocity_anomaly",
    "has_fingerprint",
    "geo_available",
    "recent_failed_norm",
    "dormancy_norm",
    "has_login_history",
]

GEO_VELOCITY_CAP_KMH = 2000.0
FAILED_ATTEMPTS_CAP = 10
DORMANCY_CAP_DAYS = 365.0


def normalize_dormancy(days):
    """Log-scale days since last login into [0, 1]; 0 when there is no history."""
    if days is None:
        return 0.0
    days = min(max(days, 0.0), DORMANCY_CAP_DAYS)
    return float(np.log1p(days) / np.log1p(DORMANCY_CAP_DAYS))


def engineer_features(features: LoginFeatures) -> np.ndarray:
    """
    Transform raw LoginFeatures into the model's input vector, ordered as
    FEATURE_NAMES (float32, shape (len(FEATURE_NAMES),)).
    """
    # Cap so a single absurd value (bad GeoIP) can't dominate.
    geo_velocity = min(features.geo_velocity_kmh, GEO_VELOCITY_CAP_KMH)

    has_fingerprint = 1 if features.fingerprint else 0
    geo_available = 1 if (features.geo_lat is not None and features.geo_lng is not None) else 0
    has_history = 0 if features.days_since_last_login is None else 1

    return np.array([
        features.hour_frequency_score,
        geo_velocity / GEO_VELOCITY_CAP_KMH,
        float(features.is_new_device),
        float(features.velocity_anomaly),
        float(has_fingerprint),
        float(geo_available),
        min(features.recent_failed_attempts, FAILED_ATTEMPTS_CAP) / FAILED_ATTEMPTS_CAP,
        normalize_dormancy(features.days_since_last_login),
        float(has_history),
    ], dtype=np.float32)
