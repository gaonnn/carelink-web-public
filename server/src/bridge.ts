import type { Express, Request } from "express";
import { sha256 } from "./auth";
import { evaluateReading } from "./alert-engine";
import { getBridgeAccountByKeyHash, insertVital } from "./store";

type BridgeReading = {
  heartRate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  measuredAt?: string;
};

const rateLimit = new Map<string, { count: number; resetAt: number }>();

function getKey(req: Request): string | null {
  const header = req.headers["x-sync-key"];
  if (typeof header === "string" && header.trim()) return header.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === "string" && authorization.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim();
  }
  return null;
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  integer = false,
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return integer ? Math.round(value) : Math.round(value * 10) / 10;
}

function parseMeasuredAt(value: unknown): Date {
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      const now = Date.now();
      if (parsed.getTime() <= now + 60_000 && parsed.getTime() >= now - 7 * 24 * 60 * 60 * 1000) {
        return parsed;
      }
    }
  }
  return new Date();
}

export function registerBridgeRoutes(app: Express) {
  app.get("/api/bridge/ping", async (req, res) => {
    const key = getKey(req);
    if (!key) {
      res.status(401).json({ ok: false, error: "missing_sync_key" });
      return;
    }
    const account = await getBridgeAccountByKeyHash(sha256(key));
    if (!account) {
      res.status(401).json({ ok: false, error: "invalid_sync_key" });
      return;
    }
    res.json({
      ok: true,
      patient: account.user.name,
      deviceName: account.profile.deviceName,
    });
  });

  app.post("/api/bridge/vitals", async (req, res) => {
    const key = getKey(req);
    if (!key) {
      res.status(401).json({ ok: false, error: "missing_sync_key" });
      return;
    }
    const keyHash = sha256(key);
    const now = Date.now();
    const limit = rateLimit.get(keyHash);
    if (!limit || limit.resetAt < now) {
      rateLimit.set(keyHash, { count: 1, resetAt: now + 5 * 60 * 1000 });
    } else {
      if (limit.count >= 180) {
        res.status(429).json({ ok: false, error: "rate_limited" });
        return;
      }
      limit.count += 1;
    }

    const account = await getBridgeAccountByKeyHash(keyHash);
    if (!account) {
      res.status(401).json({ ok: false, error: "invalid_sync_key" });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawReadings: unknown[] = Array.isArray(body?.readings)
      ? (body.readings as unknown[])
      : body
        ? [body]
        : [];
    if (rawReadings.length === 0 || rawReadings.length > 50) {
      res.status(400).json({ ok: false, error: "readings_required_1_to_50" });
      return;
    }

    let accepted = 0;
    const createdAlerts: Array<{ id: number; title: string; severity: string }> = [];
    for (const raw of rawReadings) {
      if (!raw || typeof raw !== "object") continue;
      const reading = raw as BridgeReading;
      const heartRate = clampNumber(reading.heartRate, 20, 250, true);
      const spo2 = clampNumber(reading.spo2, 50, 100, true);
      const temperature = clampNumber(reading.temperature, 30, 45, false);
      if (heartRate == null && spo2 == null && temperature == null) continue;
      const measuredAt = parseMeasuredAt(reading.measuredAt);
      await insertVital({
        userId: account.user.id,
        heartRate,
        spo2,
        temperature,
        source: "bridge",
        measuredAt,
      });
      const result = await evaluateReading({
        userId: account.user.id,
        patientName: account.user.name,
        heartRate,
        spo2,
        temperature,
        source: "bridge",
      });
      createdAlerts.push(
        ...result.created.map((alert) => ({
          id: alert.id,
          title: alert.title,
          severity: alert.severity,
        })),
      );
      accepted += 1;
    }

    res.json({
      ok: true,
      patient: account.user.name,
      accepted,
      alerts: createdAlerts,
    });
  });
}
