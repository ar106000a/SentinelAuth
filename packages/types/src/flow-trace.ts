export type TraceWorkspace = "sdk" | "packages" | "ai" | "api" | "dashboard";

export type TraceDirection = "enter" | "exit" | "call" | "error";

export interface FlowTraceEvent {
  timestamp: string;
  traceId: string;
  workspace: TraceWorkspace;
  file: string;
  fnOrRoute: string;
  direction: TraceDirection;
  durationMs: number;
  metadata: Record<string, string | number | boolean>;
}

export interface FlowTraceInput extends Omit<
  FlowTraceEvent,
  "timestamp" | "metadata"
> {
  metadata?: Record<string, unknown>;
}

const safeMetadataKeys = new Set([
  "method",
  "status",
  "outcome",
  "errorCode",
  "errorType",
  "modelVersion",
  "riskScore",
  "mfaRequired",
]);
const recordedEvents: FlowTraceEvent[] = [];
let loggingEnabled = false;

function redactMetadata(
  metadata: Record<string, unknown> | undefined
): Record<string, string | number | boolean> {
  const redacted: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (!safeMetadataKeys.has(key)) continue;
    if (typeof value === "string") {
      redacted[key] = value.slice(0, 160);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      redacted[key] = value;
    } else if (typeof value === "boolean") {
      redacted[key] = value;
    }
  }
  return redacted;
}

export function traceFlowEvent(input: FlowTraceInput): FlowTraceEvent {
  const event: FlowTraceEvent = {
    timestamp: new Date().toISOString(),
    traceId: /^[A-Za-z0-9._:-]{1,128}$/.test(input.traceId)
      ? input.traceId
      : "invalid-trace-id",
    workspace: input.workspace,
    file: input.file,
    fnOrRoute: input.fnOrRoute,
    direction: input.direction,
    durationMs: Math.max(
      0,
      Number.isFinite(input.durationMs) ? input.durationMs : 0
    ),
    metadata: redactMetadata(input.metadata),
  };
  recordedEvents.push(event);
  if (recordedEvents.length > 1000) recordedEvents.shift();
  if (loggingEnabled) console.info(JSON.stringify(event));
  return event;
}

export function setFlowTraceLogging(enabled: boolean): void {
  loggingEnabled = enabled;
}

export function getFlowTraceEvents(traceId?: string): FlowTraceEvent[] {
  return recordedEvents.filter(
    (event) => !traceId || event.traceId === traceId
  );
}

export function clearFlowTraceEvents(): void {
  recordedEvents.length = 0;
}

export function printFlowTraceSummary(events: readonly FlowTraceEvent[]): void {
  console.table(
    events.map(
      ({
        timestamp,
        traceId,
        workspace,
        fnOrRoute,
        direction,
        durationMs,
        metadata,
      }) => ({
        timestamp,
        traceId,
        workspace,
        fnOrRoute,
        direction,
        durationMs,
        status: metadata.status ?? "",
        outcome: metadata.outcome ?? "",
      })
    )
  );
}
