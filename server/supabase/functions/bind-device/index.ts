import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const PUBLISHABLE_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function serviceRequest(path: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) throw new Error("database_request_failed");
  return data;
}

function query(table: string, params: Record<string, string>): string {
  return "/rest/v1/" + table + "?" + new URLSearchParams(params).toString();
}

async function callerFromRequest(request: Request): Promise<any | null> {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: PUBLISHABLE_KEY, Authorization: authorization },
  });
  if (!response.ok) return null;
  return response.json();
}

async function isAdmin(userId: string): Promise<boolean> {
  const rows = await serviceRequest(query("carelink_admins", {
    select: "user_id",
    user_id: "eq." + userId,
    limit: "1",
  }));
  return rows.length > 0;
}

async function isAssigned(userId: string, participantId: string): Promise<boolean> {
  const rows = await serviceRequest(query("carelink_assignments", {
    select: "participant_id",
    caregiver_id: "eq." + userId,
    participant_id: "eq." + participantId,
    limit: "1",
  }));
  return rows.length > 0;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !PUBLISHABLE_KEY || !SERVICE_KEY) return json(500, { error: "server_not_configured" });

  try {
    const user = await callerFromRequest(request);
    if (!user?.id) return json(401, { error: "unauthorized" });

    const body = await request.json();
    const participantId = typeof body.participantId === "string" ? body.participantId.trim() : "";
    const deviceId = typeof body.deviceId === "string" ? body.deviceId.trim() : "";
    const rawLabel = typeof body.displayLabel === "string" ? body.displayLabel : "";
    const displayLabel = rawLabel.replace(/\s+/g, " ").trim().slice(0, 100) || "Xiaomi Smart Band 11 Active";
    const replaceExisting = body.replaceExisting === true;
    if (!participantId || deviceId.length < 2 || deviceId.length > 80) {
      return json(400, { error: "participant_or_device_invalid" });
    }

    const [participantRows, admin, assigned] = await Promise.all([
      serviceRequest(query("carelink_participants", {
        select: "id",
        id: "eq." + participantId,
        limit: "1",
      })),
      isAdmin(user.id),
      isAssigned(user.id, participantId),
    ]);
    if (!participantRows.length) return json(404, { error: "participant_not_found" });
    if (!admin && !assigned) return json(403, { error: "participant_access_denied" });

    const [participantBindings, deviceBindings] = await Promise.all([
      serviceRequest(query("carelink_device_bindings", {
        select: "device_id,participant_id,bound_at,bound_by",
        participant_id: "eq." + participantId,
        limit: "1",
      })),
      serviceRequest(query("carelink_device_bindings", {
        select: "device_id,participant_id",
        device_id: "eq." + deviceId,
        limit: "1",
      })),
    ]);

    const occupiedBy = deviceBindings.find((row: any) => row.participant_id !== participantId);
    if (occupiedBy) {
      return json(409, { error: "이 밴드는 다른 대상자에 등록되어 있어 연결할 수 없습니다.", code: "device_already_assigned" });
    }

    const existingBinding = participantBindings[0] ?? null;
    if (existingBinding && existingBinding.device_id !== deviceId && !replaceExisting) {
      return json(409, {
        error: "기존 등록과 다른 iPhone BLE 기기 ID입니다. 새 밴드 등록을 계속하려면 교체를 확인해 주세요.",
        code: "replacement_confirmation_required",
      });
    }

    await serviceRequest("/rest/v1/carelink_devices?on_conflict=device_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{
        device_id: deviceId,
        gateway_id: "onmaek-ios-" + user.id,
        display_label: displayLabel,
      }]),
    });

    if (existingBinding?.device_id === deviceId) {
      return json(200, { bound: true, deviceId, displayLabel, replaced: false });
    }

    if (existingBinding) {
      await serviceRequest(query("carelink_device_bindings", {
        device_id: "eq." + existingBinding.device_id,
        participant_id: "eq." + participantId,
      }), { method: "DELETE" });
    }

    try {
      await serviceRequest("/rest/v1/carelink_device_bindings", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{
          device_id: deviceId,
          participant_id: participantId,
          bound_by: user.id,
        }]),
      });
    } catch {
      if (existingBinding) {
        await serviceRequest("/rest/v1/carelink_device_bindings", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify([{
            device_id: existingBinding.device_id,
            participant_id: participantId,
            bound_at: existingBinding.bound_at,
            bound_by: existingBinding.bound_by,
          }]),
        }).catch(() => undefined);
      }
      throw new Error("device_binding_failed");
    }

    return json(200, {
      bound: true,
      deviceId,
      displayLabel,
      replaced: Boolean(existingBinding),
    });
  } catch {
    return json(500, { error: "device_binding_failed" });
  }
});
