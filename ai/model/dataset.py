"""
Synthetic dataset generator for the SentinelAuth risk model.

Each row is one *successful-password* login attempt (the API only asks for a
risk score after the password checked out). Label: 0 = the account owner,
1 = someone else holding the password.

Rows are drawn from named scenarios, legitimate and malicious, whose feature
distributions deliberately overlap (people travel, buy new phones, mistype
passwords and log in at odd hours; careful attackers reuse a victim's device
or log in nearby). That keeps the model honest: an AUC of 1.0 would only mean
the data was too easy.

Columns follow features.FEATURE_NAMES and the value semantics of
features.engineer_features, which in turn match what the API sends:

  hour_familiarity        API: smoothed, peak-relative hour profile score,
                          blended toward 0.5 while the user has few logins
  geo_velocity_normalized km/h from the previous login location / 2000
  is_new_device           fingerprint never seen for this user
  velocity_anomaly        many IPs hitting this account recently
  has_fingerprint         the SDK managed to compute a fingerprint
  geo_available           GeoIP resolved the request IP
  recent_failed_norm      failed attempts in the last hour / 10 (capped)
  dormancy_norm           log-scaled days since the previous login
  has_login_history       0 on the account's first login
"""

import os
import sys
from typing import Tuple

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from features import (  # noqa: E402
    DORMANCY_CAP_DAYS,
    FAILED_ATTEMPTS_CAP,
    FEATURE_NAMES,
)


# ── Sampling helpers ──────────────────────────────────────────────────────────

def _bern(rng, p, n):
    return (rng.random(n) < p).astype(float)


def _dormancy(days):
    days = np.clip(days, 0.0, DORMANCY_CAP_DAYS)
    return np.log1p(days) / np.log1p(DORMANCY_CAP_DAYS)


def _failed(rng, n, probs):
    """Failed attempts in the last hour, drawn from {0, 1, 2, ...} with probs."""
    counts = rng.choice(np.arange(len(probs)), size=n, p=np.array(probs) / np.sum(probs))
    return np.minimum(counts, FAILED_ATTEMPTS_CAP) / FAILED_ATTEMPTS_CAP


def _familiarity(rng, n, a, b, history_logins_mean=40.0):
    """
    Hour familiarity as the API computes it: a raw familiarity drawn from
    Beta(a, b), blended toward 0.5 for users with only a few logins.
    """
    raw = rng.beta(a, b, n)
    logins = rng.exponential(history_logins_mean, n)
    confidence = np.minimum(1.0, logins / 10.0)
    return confidence * raw + (1 - confidence) * 0.5


def _geo_local(rng, n):
    """Same city / region, usually 0 because the IP location did not move."""
    moved = rng.random(n) < 0.35
    return np.where(moved, rng.exponential(0.01, n).clip(0, 0.05), 0.0)


def _geo_anywhere(rng, n, impossible_share, local_share=0.25):
    """
    Attacker IP relative to the victim's last login. Some attackers use a
    proxy in the victim's own city, so a share looks perfectly local.
    """
    u = rng.random(n)
    return np.where(
        u < impossible_share,
        rng.uniform(0.46, 1.0, n),                     # > ~900 km/h: impossible travel
        np.where(
            u < impossible_share + local_share,
            _geo_local(rng, n),                        # residential proxy nearby
            rng.uniform(0.0, 0.45, n),                 # anywhere reachable
        ),
    )


def _frame(rng, n, label, *, fam, geo, new_dev, vel_anom, fp, geo_avail,
           failed, days=None, first_login_share=0.0):
    first = rng.random(n) < first_login_share
    has_history = (~first).astype(float)
    # The API reports 0 km/h whenever either location is unknown.
    geo = np.where(geo_avail > 0, geo, 0.0)
    dormancy = np.where(first, 0.0, _dormancy(days)) if days is not None else np.zeros(n)
    df = pd.DataFrame({
        "hour_familiarity":        np.where(first, 0.5, fam),
        "geo_velocity_normalized": np.where(first, 0.0, geo),
        "is_new_device":           np.where(first, 1.0, new_dev),
        "velocity_anomaly":        vel_anom,
        "has_fingerprint":         fp,
        "geo_available":           geo_avail,
        "recent_failed_norm":      failed,
        "dormancy_norm":           dormancy,
        "has_login_history":       has_history,
    })
    df["label"] = label
    return df


# ── Scenarios ─────────────────────────────────────────────────────────────────

def _legitimate(rng, n):
    shares = {
        "routine": 0.60,       # usual device, usual time
        "new_device": 0.15,    # new phone / browser / cleared storage
        "first_login": 0.12,   # just registered
        "traveler": 0.06,      # flight, new time zone
        "returning": 0.07,     # back after weeks or months
    }
    sizes = {k: int(n * v) for k, v in shares.items()}
    sizes["routine"] += n - sum(sizes.values())
    parts = []

    k = sizes["routine"]
    parts.append(_frame(
        rng, k, 0,
        # mostly their usual hours, sometimes a late night
        fam=np.where(rng.random(k) < 0.85, _familiarity(rng, k, 6, 1.5), _familiarity(rng, k, 1.5, 3)),
        geo=_geo_local(rng, k),
        new_dev=_bern(rng, 0.03, k),
        vel_anom=_bern(rng, 0.01, k),
        fp=_bern(rng, 0.97, k),
        geo_avail=_bern(rng, 0.7, k),
        failed=_failed(rng, k, [0.85, 0.10, 0.04, 0.01]),
        days=rng.lognormal(np.log(1.5), 1.0, k),
    ))

    k = sizes["new_device"]
    parts.append(_frame(
        rng, k, 0,
        fam=_familiarity(rng, k, 4, 1.8),
        geo=_geo_local(rng, k),
        new_dev=np.ones(k),
        vel_anom=_bern(rng, 0.02, k),
        fp=_bern(rng, 0.93, k),
        geo_avail=_bern(rng, 0.7, k),
        failed=_failed(rng, k, [0.70, 0.18, 0.08, 0.04]),
        days=rng.lognormal(np.log(4), 1.2, k),
    ))

    k = sizes["first_login"]
    parts.append(_frame(
        rng, k, 0,
        fam=np.full(k, 0.5), geo=np.zeros(k), new_dev=np.ones(k),
        vel_anom=_bern(rng, 0.01, k),
        fp=_bern(rng, 0.95, k),
        geo_avail=_bern(rng, 0.7, k),
        failed=_failed(rng, k, [0.85, 0.12, 0.03]),
        first_login_share=1.0,
    ))

    k = sizes["traveler"]
    parts.append(_frame(
        rng, k, 0,
        fam=_familiarity(rng, k, 2, 2),             # shifted time zone
        geo=rng.uniform(0.08, 0.45, k),             # 160-900 km/h: flights
        new_dev=_bern(rng, 0.35, k),
        vel_anom=_bern(rng, 0.03, k),
        fp=_bern(rng, 0.95, k),
        geo_avail=_bern(rng, 0.9, k),
        failed=_failed(rng, k, [0.80, 0.14, 0.06]),
        days=rng.lognormal(np.log(3), 1.0, k),
    ))

    k = sizes["returning"]
    parts.append(_frame(
        rng, k, 0,
        fam=_familiarity(rng, k, 3, 2),
        geo=_geo_local(rng, k),
        new_dev=_bern(rng, 0.45, k),
        vel_anom=_bern(rng, 0.01, k),
        fp=_bern(rng, 0.95, k),
        geo_avail=_bern(rng, 0.7, k),
        failed=_failed(rng, k, [0.50, 0.25, 0.15, 0.10]),   # forgot the password
        days=rng.uniform(20, 365, k),
    ))

    return pd.concat(parts, ignore_index=True)


def _malicious(rng, n):
    shares = {
        "credential_stuffing": 0.35,  # leaked password reused from another site
        "brute_force": 0.25,          # password guessing / spraying that worked
        "remote_takeover": 0.25,      # phished password used from elsewhere
        "stealthy_takeover": 0.15,    # infected or shared device, nearby
    }
    sizes = {k: int(n * v) for k, v in shares.items()}
    sizes["credential_stuffing"] += n - sum(sizes.values())
    parts = []

    k = sizes["credential_stuffing"]
    parts.append(_frame(
        rng, k, 1,
        fam=np.where(rng.random(k) < 0.75, _familiarity(rng, k, 1.2, 3), _familiarity(rng, k, 2, 2)),
        geo=_geo_anywhere(rng, k, 0.4),
        new_dev=_bern(rng, 0.95, k),
        vel_anom=_bern(rng, 0.5, k),
        fp=_bern(rng, 0.55, k),                     # headless browsers
        geo_avail=_bern(rng, 0.75, k),
        failed=_failed(rng, k, [0.60, 0.25, 0.10, 0.05]),   # one try per account
        days=rng.lognormal(np.log(30), 1.2, k),     # old, forgotten accounts
        first_login_share=0.08,
    ))

    k = sizes["brute_force"]
    parts.append(_frame(
        rng, k, 1,
        fam=_familiarity(rng, k, 1.5, 2.5),
        geo=_geo_anywhere(rng, k, 0.35),
        new_dev=_bern(rng, 0.9, k),
        vel_anom=_bern(rng, 0.65, k),
        fp=_bern(rng, 0.6, k),
        geo_avail=_bern(rng, 0.75, k),
        failed=_failed(rng, k, [0.05, 0.05, 0.10, 0.15, 0.15, 0.15, 0.10, 0.10, 0.05, 0.05, 0.05]),
        days=rng.lognormal(np.log(8), 1.2, k),
    ))

    k = sizes["remote_takeover"]
    parts.append(_frame(
        rng, k, 1,
        fam=_familiarity(rng, k, 1.5, 2.5),
        geo=_geo_anywhere(rng, k, 0.55),
        new_dev=_bern(rng, 0.85, k),
        vel_anom=_bern(rng, 0.2, k),
        fp=_bern(rng, 0.85, k),
        geo_avail=_bern(rng, 0.85, k),
        failed=_failed(rng, k, [0.75, 0.20, 0.05]),
        days=rng.lognormal(np.log(3), 1.0, k),
    ))

    k = sizes["stealthy_takeover"]
    parts.append(_frame(
        rng, k, 1,
        fam=_familiarity(rng, k, 2, 2),
        geo=rng.uniform(0.0, 0.3, k),
        new_dev=_bern(rng, 0.35, k),
        vel_anom=_bern(rng, 0.1, k),
        fp=_bern(rng, 0.95, k),
        geo_avail=_bern(rng, 0.7, k),
        failed=_failed(rng, k, [0.65, 0.25, 0.10]),
        days=rng.lognormal(np.log(3), 1.0, k),
    ))

    return pd.concat(parts, ignore_index=True)


# ── Public API ────────────────────────────────────────────────────────────────

def generate_dataset(
    n_samples: int = 60000,
    malicious_ratio: float = 0.15,
    random_seed: int = 42,
) -> Tuple[pd.DataFrame, pd.Series]:
    """
    Generate a labelled synthetic dataset.

    Returns:
        X: DataFrame with columns features.FEATURE_NAMES
        y: Series of labels (0 = legitimate, 1 = malicious)
    """
    rng = np.random.default_rng(random_seed)
    n_malicious = int(n_samples * malicious_ratio)
    n_legitimate = n_samples - n_malicious

    df = pd.concat(
        [_legitimate(rng, n_legitimate), _malicious(rng, n_malicious)],
        ignore_index=True,
    )
    df = df.sample(frac=1, random_state=random_seed).reset_index(drop=True)

    X = df[FEATURE_NAMES].astype(np.float32)
    y = df["label"].astype(int)
    return X, y
