import pytest
from fastapi.testclient import TestClient
from main import app
from features import FEATURE_NAMES, engineer_features, LoginFeatures
import numpy as np

# This fixture manages the test server spin-up/tear-down automatically
@pytest.fixture(scope="module")
def client():
    """Spins up the FastAPI application context automatically for tests."""
    with TestClient(app) as test_client:
        yield test_client  # This passes the fully initialized client to your tests


# ── Fixtures ──────────────────────────────────────────────────────────────────

def base_features(**overrides) -> dict:
    """Minimal valid feature vector for testing."""
    defaults = {
        "ip_address": "203.0.113.42",
        "user_agent": "Mozilla/5.0",
        "fingerprint": "testhash123",
        "login_hour": 14,
        "hour_frequency_score": 0.8,
        "geo_lat": None,
        "geo_lng": None,
        "geo_velocity_kmh": 0.0,
        "is_new_device": 0,
        "velocity_anomaly": 0,
        "recent_failed_attempts": 0,
        "days_since_last_login": 1.0,
    }
    return {**defaults, **overrides}


# ── Health ────────────────────────────────────────────────────────────────────

def test_health_returns_200(client):
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "model_loaded" in body
    assert "model_version" in body


# ── Inference endpoint ────────────────────────────────────────────────────────

def test_infer_returns_valid_score(client):
    res = client.post("/infer", json=base_features())
    assert res.status_code == 200
    body = res.json()
    assert "risk_score" in body
    assert 0.0 <= body["risk_score"] <= 1.0


def test_infer_echoes_request_id(client):
    trace_id = "flow-test-123"
    res = client.post(
        "/infer",
        headers={"X-Request-ID": trace_id},
        json=base_features(),
    )
    assert res.status_code == 200
    assert res.headers["X-Request-ID"] == trace_id


def test_infer_low_risk_normal_login(client):
    """Typical daytime login from known device should score low."""
    features = base_features(
        login_hour=14,
        hour_frequency_score=0.9,
        is_new_device=0,
        velocity_anomaly=0,
        geo_velocity_kmh=0.0,
    )
    res = client.post("/infer", json=features)
    assert res.status_code == 200
    assert res.json()["risk_score"] < 0.01


def test_infer_high_risk_all_signals(client):
    """All threat signals present should score high."""
    features = base_features(
        is_new_device=1,
        velocity_anomaly=1,
        hour_frequency_score=0.0,
        geo_velocity_kmh=1200.0,
        fingerprint=None,
    )
    res = client.post("/infer", json=features)
    assert res.status_code == 200
    assert res.json()["risk_score"] >= 0.8


def test_infer_new_device_raises_score(client):
    """New device alone should raise risk score."""
    low = client.post("/infer", json=base_features(is_new_device=0)).json()
    high = client.post("/infer", json=base_features(is_new_device=1)).json()
    assert high["risk_score"] > low["risk_score"]


def test_infer_impossible_travel_raises_score(client):
    """Geo velocity above 900 km/h should raise risk score."""
    normal = client.post("/infer", json=base_features(geo_velocity_kmh=0.0)).json()
    impossible = client.post("/infer", json=base_features(geo_velocity_kmh=1500.0)).json()
    assert impossible["risk_score"] > normal["risk_score"]


def test_infer_velocity_anomaly_raises_score(client):
    """Velocity anomaly flag should raise risk score."""
    clean = client.post("/infer", json=base_features(velocity_anomaly=0)).json()
    flagged = client.post("/infer", json=base_features(velocity_anomaly=1)).json()
    assert flagged["risk_score"] > clean["risk_score"]


def test_infer_rejects_invalid_hour(client):
    """login_hour must be 0-23."""
    res = client.post("/infer", json=base_features(login_hour=25))
    assert res.status_code == 422


def test_infer_rejects_invalid_frequency_score(client):
    """hour_frequency_score must be 0.0-1.0."""
    res = client.post("/infer", json=base_features(hour_frequency_score=1.5))
    assert res.status_code == 422


def test_infer_rejects_negative_velocity(client):
    """geo_velocity_kmh must be non-negative."""
    res = client.post("/infer", json=base_features(geo_velocity_kmh=-10.0))
    assert res.status_code == 422


def test_infer_rejects_missing_required_fields(client):
    """ip_address and login_hour are required."""
    res = client.post("/infer", json={"user_agent": "test"})
    assert res.status_code == 422


def test_infer_accepts_null_optional_fields(client):
    """Optional fields can be null."""
    features = base_features(fingerprint=None, geo_lat=None, geo_lng=None)
    res = client.post("/infer", json=features)
    assert res.status_code == 200


# ── Feature engineering ───────────────────────────────────────────────────────

def feature(vector, name):
    return vector[FEATURE_NAMES.index(name)]


def test_engineer_features_returns_correct_shape(client):
    features = LoginFeatures(**base_features())
    vector = engineer_features(features)
    assert vector.shape == (len(FEATURE_NAMES),)
    assert vector.dtype == np.float32


def test_engineer_features_ignores_raw_utc_hour(client):
    """Time zones make the raw UTC hour meaningless; only familiarity counts."""
    v3 = engineer_features(LoginFeatures(**base_features(login_hour=3)))
    v14 = engineer_features(LoginFeatures(**base_features(login_hour=14)))
    assert np.array_equal(v3, v14)


def test_engineer_features_velocity_capped(client):
    """Velocity above 2000 should be capped at 1.0 in feature vector."""
    vector = engineer_features(LoginFeatures(**base_features(geo_velocity_kmh=9999.0)))
    assert feature(vector, "geo_velocity_normalized") == pytest.approx(1.0)


def test_engineer_features_no_fingerprint_flag(client):
    """has_fingerprint should be 0 when fingerprint is None."""
    vector = engineer_features(LoginFeatures(**base_features(fingerprint=None)))
    assert feature(vector, "has_fingerprint") == 0.0


def test_engineer_features_geo_available_flag(client):
    """geo_available should be 1 when both lat and lng are present."""
    vector = engineer_features(LoginFeatures(**base_features(geo_lat=33.6844, geo_lng=73.0479)))
    assert feature(vector, "geo_available") == 1.0


def test_engineer_features_failed_attempts_capped(client):
    vector = engineer_features(LoginFeatures(**base_features(recent_failed_attempts=50)))
    assert feature(vector, "recent_failed_norm") == pytest.approx(1.0)


def test_engineer_features_login_history(client):
    first = engineer_features(LoginFeatures(**base_features(days_since_last_login=None)))
    assert feature(first, "has_login_history") == 0.0
    assert feature(first, "dormancy_norm") == 0.0
    year = engineer_features(LoginFeatures(**base_features(days_since_last_login=900)))
    assert feature(year, "has_login_history") == 1.0
    assert feature(year, "dormancy_norm") == pytest.approx(1.0)


def test_older_api_payload_without_new_fields_still_scores(client):
    """An API that predates the new fields must keep working (fields default)."""
    payload = base_features()
    payload.pop("recent_failed_attempts", None)
    payload.pop("days_since_last_login", None)
    res = client.post("/infer", json=payload)
    assert res.status_code == 200


# ── Model loading ──────────────────────────────────────────────────────────────

def test_model_produces_calibrated_scores(client):
    """
    Model should score clearly legitimate logins low
    and clearly malicious logins high.
    Only runs when a trained model exists.
    """
    import os
    from main import MODEL_PATH

    if not os.path.exists(MODEL_PATH) or os.path.getsize(MODEL_PATH) == 0:
        pytest.skip("No trained model — skipping calibration test")

    # Clearly legitimate — business hours, known device, no anomalies
    legitimate = base_features(
        login_hour=14,
        hour_frequency_score=0.95,
        is_new_device=0,
        velocity_anomaly=0,
        geo_velocity_kmh=0.0,
        fingerprint="knowndevice123",
    )

    # Clearly malicious — night, new device, anomalies, impossible travel
    malicious = base_features(
        login_hour=3,
        hour_frequency_score=0.02,
        is_new_device=1,
        velocity_anomaly=1,
        geo_velocity_kmh=1500.0,
        fingerprint=None,
    )

    leg_res = client.post("/infer", json=legitimate).json()
    mal_res = client.post("/infer", json=malicious).json()

    assert leg_res["risk_score"] < mal_res["risk_score"]
    assert leg_res["risk_score"] < 0.4
    assert mal_res["risk_score"] > 0.6


def test_model_version_is_xgboost_when_loaded(client):
    """Model version should reflect xgboost when model file exists."""
    import os
    from main import MODEL_PATH

    if not os.path.exists(MODEL_PATH) or os.path.getsize(MODEL_PATH) == 0:
        pytest.skip("No trained model — skipping version test")

    res = client.get("/health")
    body = res.json()

    assert body["model_loaded"] is True
    assert body["model_version"] == "xgboost-v2"

def test_model_separates_impossible_travel_from_normal(client):
    import os
    from main import MODEL_PATH

    if not os.path.exists(MODEL_PATH) or os.path.getsize(MODEL_PATH) == 0:
        pytest.skip("No trained model — skipping separation test")

    # Legitimate — genuinely low velocity, same-region login
    legitimate_travel = base_features(
        login_hour=14,
        hour_frequency_score=0.6,
        is_new_device=0,
        velocity_anomaly=0,
        geo_velocity_kmh=50.0,  # local travel, not near threshold
        fingerprint="knowndevice123",
    )

    # Impossible travel — well above threshold
    impossible_travel = base_features(
        login_hour=14,
        hour_frequency_score=0.6,
        is_new_device=0,
        velocity_anomaly=0,
        geo_velocity_kmh=5000.0,
        fingerprint="knowndevice123",
    )

    leg_res = client.post("/infer", json=legitimate_travel).json()
    imp_res = client.post("/infer", json=impossible_travel).json()

    assert imp_res["risk_score"] > leg_res["risk_score"]


def _require_model():
    import os
    from main import MODEL_PATH

    if not os.path.exists(MODEL_PATH) or os.path.getsize(MODEL_PATH) == 0:
        pytest.skip("No trained model")


def score(client, **overrides):
    return client.post("/infer", json=base_features(**overrides)).json()["risk_score"]


def test_everyday_logins_stay_below_default_threshold(client):
    """Ordinary sign-ins must not trip MFA at the default threshold (0.7)."""
    _require_model()
    assert score(client, hour_frequency_score=0.95) < 0.1
    assert score(client, hour_frequency_score=0.9, is_new_device=1) < 0.3
    assert score(client, hour_frequency_score=0.9, recent_failed_attempts=2) < 0.1
    first_login = score(client, hour_frequency_score=0.5, is_new_device=1, days_since_last_login=None)
    assert first_login < 0.3


def test_attacks_score_high(client):
    _require_model()
    assert score(client, hour_frequency_score=0.4, is_new_device=1, recent_failed_attempts=8) > 0.7
    assert score(client, geo_lat=33.6, geo_lng=73.0, geo_velocity_kmh=5000.0) > 0.7
    assert score(client, hour_frequency_score=0.15, is_new_device=1, fingerprint=None,
                 velocity_anomaly=1, days_since_last_login=120.0) > 0.7


def test_failed_attempts_raise_score(client):
    _require_model()
    few = score(client, is_new_device=1, recent_failed_attempts=0)
    many = score(client, is_new_device=1, recent_failed_attempts=6)
    assert many > few



def test_websites_get_no_answer_they_can_read(client):
    """Only the API talks to this service, never a browser."""
    response = client.get("/health", headers={"Origin": "https://evil.example"})
    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers
