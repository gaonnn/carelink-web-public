import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const PUBLISHABLE_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SYNC_SECRET = Deno.env.get("CARELINK_SYNC_SECRET") ?? "";
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-carelink-sync-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Reading = {
  heartRate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  measuredAt?: string;
  source?: "ble" | "health" | "manual";
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function api(path: string, options: RequestInit = {}, service = true): Promise<any> {
  const key = service ? SERVICE_KEY : PUBLISHABLE_KEY;
  const response = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let data: any = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!response.ok) throw new Error("CareLink database request failed (" + response.status + ")");
  return data;
}

function query(table: string, params: Record<string, string>): string {
  const search = new URLSearchParams(params);
  return "/rest/v1/" + table + "?" + search.toString();
}

function numeric(value: unknown, min: number, max: number, integer = false): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (integer && !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

function validMeasuredAt(raw: unknown): string {
  const now = Date.now();
  const parsed = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed > now + 60_000 || parsed < now - 7 * 86400_000) {
    throw new Error("Invalid measurement time");
  }
  return new Date(parsed).toISOString();
}

async function isAdmin(userId: string): Promise<boolean> {
  const rows = await api(query("carelink_admins", {
    select: "user_id",
    user_id: "eq." + userId,
    limit: "1",
  }));
  return rows.length > 0;
}

async function isAssigned(userId: string, participantId: string): Promise<boolean> {
  const rows = await api(query("carelink_assignments", {
    select: "participant_id",
    caregiver_id: "eq." + userId,
    participant_id: "eq." + participantId,
    limit: "1",
  }));
  return rows.length > 0;
}

async function getBinding(participantId: string, deviceId: string) {
  const rows = await api(query("carelink_device_bindings", {
    select: "device_id,participant_id,bound_at",
    participant_id: "eq." + participantId,
    device_id: "eq." + deviceId,
    limit: "1",
  }));
  if (!rows.length) return null;
  const devices = await api(query("carelink_devices", {
    select: "device_id,gateway_id",
    device_id: "eq." + deviceId,
    limit: "1",
  }));
  if (!devices.length) return null;
  return { ...rows[0], gateway_id: devices[0].gateway_id };
}

async function profileFor(participantId: string) {
  const rows = await api(query("carelink_profiles", {
    select: "hr_min,hr_max,spo2_min,temp_min,temp_max",
    participant_id: "eq." + participantId,
    limit: "1",
  }));
  return rows[0] ?? {
    hr_min: 50, hr_max: 120, spo2_min: 92, temp_min: 35.5, temp_max: 37.5,
  };
}

function isOutOfRange(metric: string, value: number, profile: Record<string, number>): boolean {
  if (metric === "heart_rate") return value < profile.hr_min || value > profile.hr_max;
  if (metric === "spo2") return value < profile.spo2_min;
  return value < profile.temp_min || value > profile.temp_max;
}

function alertText(metric: string, value: number, profile: Record<string, number>) {
  if (metric === "heart_rate") {
    const outside = value < profile.hr_min ? "낮아요" : "높아요";
    return { title: "심박수를 확인해 주세요", message: "심박수 " + value + " bpm가 설정 기준을 벗어났어요." + outside };
  }
  if (metric === "spo2") {
    return { title: "산소포화도를 확인해 주세요", message: "산소포화도 " + value + "%가 설정 기준보다 낮아요." };
  }
  return { title: "체온을 확인해 주세요", message: "체온 " + value.toFixed(1) + "°C가 설정 기준을 벗어났어요." };
}

async function pushAlert(participantId: string, alert: Record<string, unknown>, callerId?: string) {
  if (Deno.env.get("CARELINK_ENABLE_EXPO_PUSH") !== "1") return;
  const assignments = await api(query("carelink_assignments", {
    select: "caregiver_id",
    participant_id: "eq." + participantId,
  }));
  const admins = await api(query("carelink_admins", { select: "user_id" }));
  const recipients = new Set<string>([
    ...(assignments ?? []).map((row: any) => row.caregiver_id),
    ...(admins ?? []).map((row: any) => row.user_id),
  ]);
  if (callerId) recipients.add(callerId);
  if (!recipients.size) return;
  const tokens = await api(query("carelink_push_tokens", {
    select: "expo_push_token",
    user_id: "in.(" + Array.from(recipients).join(",") + ")",
  }));
  const pushTokens = (tokens ?? []).map((row: any) => row.expo_push_token).filter(Boolean);
  for (let start = 0; start < pushTokens.length; start += 100) {
    const messages = pushTokens.slice(start, start + 100).map((to: string) => ({
      to,
      sound: "default",
      priority: "high",
      title: alert.title,
      body: alert.message,
      data: { participantId, alertId: alert.id },
    }));
    if (messages.length) {
      await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages),
      }).catch(() => undefined);
    }
  }
}

async function evaluateMetric(
  participantId: string,
  metric: "heart_rate" | "spo2" | "temperature",
  callerId?: string,
): Promise<any[]> {
  const profile = await profileFor(participantId);
  const table = metric === "temperature" ? "carelink_temperature_readings" : "band_measurements";
  const rows = metric === "temperature"
    ? await api(query(table, {
        select: "id,value,measured_at",
        participant_id: "eq." + participantId,
        order: "measured_at.desc",
        limit: "2",
      }))
    : await api(query(table, {
        select: "id,value,measured_at,metric",
        user_id: "eq." + participantId,
        metric: "eq." + metric,
        order: "measured_at.desc",
        limit: "2",
      }));
  if (rows.length < 2 || !rows.every((row: any) => isOutOfRange(metric, Number(row.value), profile))) return [];
  const recent = await api(query("carelink_alerts", {
    select: "id",
    participant_id: "eq." + participantId,
    metric: "eq." + metric,
    created_at: "gte." + new Date(Date.now() - 10 * 60_000).toISOString(),
    limit: "1",
  }));
  if (recent.length) return [];
  const value = Number(rows[0].value);
  const text = alertText(metric, value, profile);
  const created = await api("/rest/v1/carelink_alerts", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify([{
      participant_id: participantId,
      metric,
      severity: metric === "spo2" && value < profile.spo2_min - 3 ? "critical" : "warning",
      title: text.title,
      message: text.message,
      value,
      threshold: metric === "heart_rate"
        ? profile.hr_min + "–" + profile.hr_max + " bpm"
        : metric === "spo2"
          ? profile.spo2_min + "% 이상"
          : profile.temp_min + "–" + profile.temp_max + "°C",
    }]),
  });
  const alert = created?.[0];
  if (alert) await pushAlert(participantId, alert, callerId);
  return alert ? [alert] : [];
}

async function syncCheck(request: Request): Promise<Response> {
  if (!SYNC_SECRET || request.headers.get("x-carelink-sync-secret") !== SYNC_SECRET) {
    return json(401, { error: "unauthorized" });
  }
  const body = await request.json();
  const participantId = typeof body.participantId === "string" ? body.participantId : "";
  const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";
  const metric = body.metric === "spo2" ? "spo2" : null;
  if (!participantId || !deviceId || !metric) return json(400, { error: "invalid_scope" });
  const binding = await getBinding(participantId, deviceId);
  if (!binding) return json(403, { error: "device_not_bound" });
  if (typeof body.gatewayId === "string" && body.gatewayId !== binding.gateway_id) {
    return json(403, { error: "gateway_mismatch" });
  }
  const recent = await api(query("band_measurements", {
    select: "id",
    user_id: "eq." + participantId,
    device_id: "eq." + deviceId,
    gateway_id: "eq." + binding.gateway_id,
    metric: "eq." + metric,
    source: "eq.mi_fitness_cloud",
    order: "measured_at.desc",
    limit: "1",
  }));
  if (!recent.length) return json(200, { accepted: 0, alerts: [] });
  const alerts = await evaluateMetric(participantId, metric);
  return json(200, { accepted: 1, alerts });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !PUBLISHABLE_KEY || !SERVICE_KEY) return json(500, { error: "server_not_configured" });

  try {
    if (SYNC_SECRET && request.headers.get("x-carelink-sync-secret")) {
      return await syncCheck(request);
    }

    const authorization = request.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json(401, { error: "unauthorized" });
    const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: PUBLISHABLE_KEY, Authorization: authorization },
    });
    if (!userResponse.ok) return json(401, { error: "invalid_session" });
    const user = await userResponse.json();
    const body = await request.json();
    const participantId = typeof body.participantId === "string" ? body.participantId : "";
    const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";
    const readings = Array.isArray(body.readings) ? body.readings as Reading[] : [];
    if (!participantId || readings.length < 1 || readings.length > 30) {
      return json(400, { error: "invalid_request" });
    }

    const [admin, assigned] = await Promise.all([
      isAdmin(user.id),
      isAssigned(user.id, participantId),
    ]);
    if (!admin && !assigned) return json(403, { error: "participant_access_denied" });

    const usesBand = readings.some((reading) => reading.heartRate != null || reading.spo2 != null);
    const binding = usesBand && deviceId ? await getBinding(participantId, deviceId) : null;
    if (usesBand && !binding) return json(403, { error: "device_not_bound" });

    const profile = await profileFor(participantId);
    let accepted = 0;
    const alertRows: any[] = [];
    const metrics = new Set<"heart_rate" | "spo2" | "temperature">();

    for (const reading of readings) {
      const measuredAt = validMeasuredAt(reading.measuredAt);
      const source = reading.source === "health" ? "health" : reading.source === "manual" ? "manual" : "ble";
      const heartRate = numeric(reading.heartRate, 20, 250, true);
      const spo2 = numeric(reading.spo2, 50, 100, true);
      const temperature = numeric(reading.temperature, 30, 45);
      if (reading.heartRate != null && heartRate == null) continue;
      if (reading.spo2 != null && spo2 == null) continue;
      if (reading.temperature != null && temperature == null) continue;

      if (heartRate != null && binding) {
        await api(query("band_measurements", { on_conflict: "device_id,metric,measured_at,value" }), {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify([{
            gateway_id: binding.gateway_id,
            device_id: binding.device_id,
            user_id: participantId,
            metric: "heart_rate",
            value: heartRate,
            measured_at: measuredAt,
            received_at: new Date().toISOString(),
            source,
            validation: "candidate",
          }]),
        });
        metrics.add("heart_rate");
      }
      if (spo2 != null && binding) {
        await api(query("band_measurements", { on_conflict: "device_id,metric,measured_at,value" }), {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify([{
            gateway_id: binding.gateway_id,
            device_id: binding.device_id,
            user_id: participantId,
            metric: "spo2",
            value: spo2,
            measured_at: measuredAt,
            received_at: new Date().toISOString(),
            source,
            validation: "candidate",
          }]),
        });
        metrics.add("spo2");
      }
      if (temperature != null) {
        await api(query("carelink_temperature_readings", {
          on_conflict: "participant_id,measured_at,value",
        }), {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify([{
            participant_id: participantId,
            value: temperature,
            measured_at: measuredAt,
            received_at: new Date().toISOString(),
            source: "manual",
          }]),
        });
        metrics.add("temperature");
      }
      if (heartRate != null || spo2 != null || temperature != null) accepted += 1;
    }

    for (const metric of metrics) {
      alertRows.push(...await evaluateMetric(participantId, metric, user.id));
    }
    return json(200, { accepted, alerts: alertRows, thresholdDefaults: profile });
  } catch (error) {
    const message = error instanceof Error ? error.message : "request_failed";
    if (message === "Invalid measurement time") return json(400, { error: "invalid_measurement_time" });
    return json(500, { error: "ingest_failed" });
  }
});
