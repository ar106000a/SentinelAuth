"""
XGBoost training pipeline for SentinelAuth risk model.

Usage:
    python model/train.py

Outputs:
    model/sentinel.ubj  — trained XGBoost model
    model/metrics.json  — evaluation metrics
"""

import os
import sys
import json
import logging

import numpy as np
import xgboost as xgb
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import (
    classification_report,
    roc_auc_score,
    confusion_matrix,
)

# Add parent directory to path so we can import dataset
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from model.dataset import generate_dataset
from features import FEATURE_NAMES, LoginFeatures, engineer_features

# Direction each feature may push the risk score (+1 up, -1 down, 0 free).
# Keeps the model explainable and stops it learning quirks of the synthetic
# data, e.g. a new device can never make a login look *safer*.
MONOTONE = {
    "hour_familiarity": -1,
    "geo_velocity_normalized": 1,
    "is_new_device": 1,
    "velocity_anomaly": 1,
    "has_fingerprint": -1,
    "geo_available": 0,
    "recent_failed_norm": 1,
    "dormancy_norm": 1,
    "has_login_history": 0,
}

# Reference logins checked after every training run (and in tests).
SCENARIOS = {
    "routine login (usual device and hour)": dict(hour_frequency_score=0.95, days_since_last_login=1.0),
    "first login after sign-up": dict(hour_frequency_score=0.5, is_new_device=1, days_since_last_login=None),
    "usual hour, new device": dict(hour_frequency_score=0.9, is_new_device=1, days_since_last_login=2.0),
    "odd hour, usual device": dict(hour_frequency_score=0.1, days_since_last_login=1.0),
    "two typos then success": dict(hour_frequency_score=0.9, recent_failed_attempts=2, days_since_last_login=1.0),
    "new device at an odd hour": dict(hour_frequency_score=0.1, is_new_device=1, days_since_last_login=2.0),
    "impossible travel (5000 km/h)": dict(hour_frequency_score=0.6, geo_velocity_kmh=5000.0, days_since_last_login=1.0),
    "brute force success (8 failures, new device)": dict(hour_frequency_score=0.4, is_new_device=1, recent_failed_attempts=8, days_since_last_login=5.0),
    "credential stuffing (dormant, new device, no fingerprint, velocity)": dict(
        hour_frequency_score=0.15, is_new_device=1, fingerprint=None, velocity_anomaly=1, days_since_last_login=120.0),
}


def scenario_scores(booster) -> dict:
    base = dict(ip_address="203.0.113.42", user_agent="Mozilla/5.0", fingerprint="known-device",
                login_hour=14, geo_lat=33.68, geo_lng=73.04)
    rows = [engineer_features(LoginFeatures(**{**base, **v})) for v in SCENARIOS.values()]
    preds = booster.predict(xgb.DMatrix(np.vstack(rows), feature_names=FEATURE_NAMES))
    return {name: round(float(p), 4) for name, p in zip(SCENARIOS, preds)}

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(message)s")
logger = logging.getLogger(__name__)

MODEL_PATH = os.path.join(os.path.dirname(__file__), "sentinel.ubj")
METRICS_PATH = os.path.join(os.path.dirname(__file__), "metrics.json")


def train():
    # ── 1. Generate dataset ───────────────────────────────────────────────────
    logger.info("Generating synthetic dataset...")
    X, y = generate_dataset(n_samples=60000, malicious_ratio=0.15)

    logger.info(
        "Dataset: %d samples | %d legitimate | %d malicious",
        len(y), (y == 0).sum(), (y == 1).sum()
    )

    # ── 2. Train / validation split ───────────────────────────────────────────
    X_train, X_val, y_train, y_val = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    logger.info(
        "Split: %d train | %d validation", len(y_train), len(y_val)
    )

    # ── 3. XGBoost DMatrix ────────────────────────────────────────────────────
    dtrain = xgb.DMatrix(X_train, label=y_train, feature_names=FEATURE_NAMES)
    dval = xgb.DMatrix(X_val, label=y_val, feature_names=FEATURE_NAMES)

    # ── 4. Hyperparameters ────────────────────────────────────────────────────
    # Scale pos weight handles class imbalance:
    # if 15% malicious → ratio = 85/15 ≈ 5.67
    # No scale_pos_weight: re-weighting classes would inflate every score.
    # Unweighted, the output stays a probability, which is what a tenant's
    # riskThreshold (e.g. 0.7) assumes.
    params = {
        "objective": "binary:logistic",
        "eval_metric": ["logloss", "auc"],
        "max_depth": 5,
        "learning_rate": 0.08,
        "subsample": 0.8,
        "colsample_bytree": 0.9,
        "min_child_weight": 5,
        "monotone_constraints": "(" + ",".join(str(MONOTONE[f]) for f in FEATURE_NAMES) + ")",
        "seed": 42,
    }

    logger.info("Training XGBoost model...")

    # ── 5. Train with early stopping ──────────────────────────────────────────
    model = xgb.train(
        params,
        dtrain,
        num_boost_round=300,
        evals=[(dtrain, "train"), (dval, "val")],
        early_stopping_rounds=20,
        verbose_eval=50,
    )

    # ── 6. Evaluate ───────────────────────────────────────────────────────────
    logger.info("Evaluating on validation set...")
    y_pred_proba = model.predict(dval)

    # Try multiple thresholds — lower threshold = more sensitive (catches more attacks)
    # but more false positives (more legitimate users get MFA challenged)
    thresholds = [0.3, 0.5, 0.7]
    best_threshold = 0.5
    best_f1 = 0.0

    for threshold in thresholds:
        y_pred = (y_pred_proba >= threshold).astype(int)
        report = classification_report(y_val, y_pred, output_dict=True)
        f1 = report["1"]["f1-score"]
        logger.info("Threshold %.1f → F1=%.4f", threshold, f1)
        if f1 > best_f1:
            best_f1 = f1
            best_threshold = threshold

    logger.info("Best threshold: %.1f", best_threshold)

    # Final evaluation at best threshold
    y_pred_final = (y_pred_proba >= best_threshold).astype(int)
    cm = confusion_matrix(y_val, y_pred_final)
    tn, fp, fn, tp = cm.ravel()

    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    fnr = fn / (fn + tp) if (fn + tp) > 0 else 0.0
    auc = roc_auc_score(y_val, y_pred_proba)

    metrics = {
        "auc_roc": round(float(auc), 4),
        "fpr": round(float(fpr), 4),
        "fnr": round(float(fnr), 4),
        "threshold": best_threshold,
        "true_positives": int(tp),
        "true_negatives": int(tn),
        "false_positives": int(fp),
        "false_negatives": int(fn),
        "best_iteration": model.best_iteration,
        "features": FEATURE_NAMES,
        "feature_importance_gain": {
            k: round(float(v), 3) for k, v in sorted(
                model.get_score(importance_type="gain").items(), key=lambda kv: -kv[1])
        },
        "scenario_scores": scenario_scores(model),
    }

    logger.info("=" * 50)
    logger.info("AUC-ROC:  %.4f", metrics["auc_roc"])
    logger.info("FPR:      %.4f (%.1f%% legitimate users unnecessarily challenged)",
                fpr, fpr * 100)
    logger.info("FNR:      %.4f (%.1f%% attacks missed)",
                fnr, fnr * 100)
    logger.info("=" * 50)
    for name, score in metrics["scenario_scores"].items():
        logger.info("  %.3f  %s", score, name)

    # ── 7. Save model and metrics ─────────────────────────────────────────────
    model.save_model(MODEL_PATH)
    logger.info("Model saved to %s", MODEL_PATH)

    with open(METRICS_PATH, "w") as f:
        json.dump(metrics, f, indent=2)
    logger.info("Metrics saved to %s", METRICS_PATH)

    return model, metrics


if __name__ == "__main__":
    model, metrics = train()
    logger.info("Training complete.")