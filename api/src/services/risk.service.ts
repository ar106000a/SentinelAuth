import axios from "axios";
import { randomUUID } from "crypto";
import { traceFlowEvent } from "@sentinelauth/types";
import { env } from "../config/env";

export interface LoginFeatureVector {
  ip_address: string;
  user_agent: string;
  login_hour: number;
  fingerprint: string | null;
  hour_frequency_score: number;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_velocity_kmh: number;
  is_new_device: number;
  velocity_anomaly: number;
  recent_failed_attempts: number;
  /** null on the account's first login. */
  days_since_last_login: number | null;
}
export interface InferenceResult {
  risk_score: number;
  model_version: string;
}

/** Where a score came from: the model, or the fail-open/closed fallback. */
export interface RiskScoreOutcome {
  source: "model" | "fallback";
  modelVersion: string | null;
}

export async function getRiskScore(
  features: LoginFeatureVector,
  failOpen: boolean,
  traceId: string = randomUUID(),
  onOutcome?: (outcome: RiskScoreOutcome) => void,
  timeoutMs: number = env.AI_ENGINE_TIMEOUT_MS
): Promise<number> {
  const startedAt = Date.now();
  traceFlowEvent({
    traceId,
    workspace: "api",
    file: "api/src/services/risk.service.ts",
    fnOrRoute: "getRiskScore -> POST /infer",
    direction: "call",
    durationMs: 0,
    metadata: { method: "POST" },
  });
  try {
    const res = await axios.post<InferenceResult>(
      `${env.AI_ENGINE_URL}/infer`,
      features,
      {
        timeout: timeoutMs,
        headers: { "X-Request-ID": traceId },
      }
    );

    const score = res.data.risk_score;
    // NaN is never over a threshold, so it would pass for "no risk".
    if (!Number.isFinite(score)) {
      throw new Error("its answer holds no usable score");
    }
    traceFlowEvent({
      traceId,
      workspace: "api",
      file: "api/src/services/risk.service.ts",
      fnOrRoute: "getRiskScore -> POST /infer",
      direction: "exit",
      durationMs: Date.now() - startedAt,
      metadata: {
        method: "POST",
        status: res.status,
        riskScore: Math.max(0.0, Math.min(1.0, score)),
      },
    });
    onOutcome?.({
      source: "model",
      modelVersion: res.data.model_version ?? null,
    });
    return Math.max(0.0, Math.min(1.0, score));
  } catch (error) {
    traceFlowEvent({
      traceId,
      workspace: "api",
      file: "api/src/services/risk.service.ts",
      fnOrRoute: "getRiskScore -> POST /infer",
      direction: "error",
      durationMs: Date.now() - startedAt,
      metadata: {
        method: "POST",
        errorType: error instanceof Error ? error.name : "UnknownError",
      },
    });
    if (axios.isAxiosError(error) && error.code === "ECONNABORTED") {
      console.warn("AI_ENGINE_TIMEOUT _ applying failopen behaviour.");
    } else {
      console.warn("AI engine unavailable: ", (error as Error).message);
    }
    // failOpen=true  → allow login with neutral score (0.5)
    // failOpen=false → block login by returning maximum risk score
    onOutcome?.({ source: "fallback", modelVersion: null });
    return failOpen ? 0.5 : 1.0;
  }
}

export function assembleFeatureVector(params: {
  ipAddress: string;
  userAgent: string;
  fingerprint: string | null;
  loginHour: number;
  hourFrequencyScore: number;
  geoLat: number | null;
  geoLng: number | null;
  geoVelocityKmh: number;
  isNewDevice: boolean;
  velocityAnomaly: boolean;
  recentFailedAttempts?: number;
  daysSinceLastLogin?: number | null;
}): LoginFeatureVector {
  return {
    ip_address: params.ipAddress,
    user_agent: params.userAgent,
    fingerprint: params.fingerprint,
    login_hour: params.loginHour,
    hour_frequency_score: params.hourFrequencyScore,
    geo_lat: params.geoLat,
    geo_lng: params.geoLng,
    geo_velocity_kmh: params.geoVelocityKmh,
    is_new_device: params.isNewDevice ? 1 : 0,
    velocity_anomaly: params.velocityAnomaly ? 1 : 0,
    recent_failed_attempts: Math.max(
      0,
      Math.floor(params.recentFailedAttempts ?? 0)
    ),
    days_since_last_login:
      params.daysSinceLastLogin == null
        ? null
        : Math.round(params.daysSinceLastLogin * 1000) / 1000,
  };
}
