import { env } from "cloudflare:workers";

type PerformanceOperation = "item_save" | "qr_scan";

type PerformanceRow = {
  operation: PerformanceOperation;
  duration_ms: number;
  detail_json: string;
  created_at: string;
};

const operations = new Set<PerformanceOperation>(["item_save", "qr_scan"]);
const detailKeys = new Set([
  "cameraReadyMs",
  "databaseMs",
  "decoder",
  "photoBytes",
  "photoCount",
  "photoPrepMs",
  "photoUploadMs",
  "requestMs",
  "serverMs",
]);

function requireDb() {
  if (!env.DB) throw new Error("Database is not configured yet.");
  return env.DB;
}

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

function cleanDetails(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  const cleaned: Record<string, boolean | number | string> = {};
  for (const [key, detail] of Object.entries(value)) {
    if (!detailKeys.has(key)) continue;
    if (typeof detail === "number" && Number.isFinite(detail)) {
      cleaned[key] = Math.max(0, Math.min(Math.round(detail), 100_000_000));
    } else if (typeof detail === "string") {
      cleaned[key] = detail.slice(0, 32);
    } else if (typeof detail === "boolean") {
      cleaned[key] = detail;
    }
  }
  return cleaned;
}

function parseDetails(value: string) {
  try {
    return cleanDetails(JSON.parse(value));
  } catch {
    return {};
  }
}

export async function GET() {
  try {
    const result = await requireDb()
      .prepare(
        `SELECT operation, duration_ms, detail_json, created_at
         FROM performance_events
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .all<PerformanceRow>();

    return json({
      events: (result.results ?? []).map((event: PerformanceRow) => ({
        operation: event.operation,
        durationMs: event.duration_ms,
        details: parseDetails(event.detail_json),
        createdAt: event.created_at,
      })),
    });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Performance history unavailable." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      operation?: unknown;
      durationMs?: unknown;
      details?: unknown;
    };
    const operation = body.operation;
    const durationMs = Number(body.durationMs);

    if (typeof operation !== "string" || !operations.has(operation as PerformanceOperation)) {
      return json({ error: "Unknown performance operation." }, { status: 400 });
    }
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 300_000) {
      return json({ error: "Invalid performance duration." }, { status: 400 });
    }

    await requireDb()
      .prepare(
        `INSERT INTO performance_events
         (id, operation, duration_ms, detail_json, created_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      )
      .bind(
        crypto.randomUUID(),
        operation,
        Math.round(durationMs),
        JSON.stringify(cleanDetails(body.details)),
      )
      .run();

    return json({ ok: true }, { status: 201 });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Could not record performance." },
      { status: 500 },
    );
  }
}
