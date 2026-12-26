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
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!response.ok) throw new Error("Supabase admin operation failed (" + response.status + ")");
  return data;
}

function restQuery(table: string, params: Record<string, string>): string {
  return "/rest/v1/" + table + "?" + new URLSearchParams(params).toString();
}

async function callerFrom(request: Request): Promise<any | null> {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: PUBLISHABLE_KEY, Authorization: authorization },
  });
  if (!response.ok) return null;
  return response.json();
}

async function adminRows(): Promise<Array<{ user_id: string }>> {
  return serviceRequest(restQuery("carelink_admins", { select: "user_id" }));
}

async function authAdminRequest(path: string, method = "GET", body?: unknown): Promise<any> {
  return serviceRequest("/auth/v1/admin/users" + path, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function listAuthUsers(): Promise<any[]> {
  const users: any[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const result = await authAdminRequest("?page=" + page + "&per_page=1000");
    const batch = Array.isArray(result?.users) ? result.users : [];
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

function participantIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const ids = Array.from(new Set(value.filter((item) => typeof item === "string" && item.length > 0)));
  return ids.length === value.length ? ids : null;
}

function profileNumber(value: unknown, minimum: number, maximum: number, integer = false): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < minimum || number > maximum) return null;
  if (integer && !Number.isInteger(number)) return null;
  return number;
}

async function assertParticipantsExist(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const rows = await serviceRequest(restQuery("carelink_participants", {
    select: "id",
    id: "in.(" + ids.join(",") + ")",
  }));
  if (rows.length !== ids.length) throw new Error("invalid_participant");
}

async function replaceAssignments(userId: string, ids: string[]): Promise<void> {
  await assertParticipantsExist(ids);
  await serviceRequest(restQuery("carelink_assignments", { caregiver_id: "eq." + userId }), {
    method: "DELETE",
  });
  if (ids.length) {
    await serviceRequest("/rest/v1/carelink_assignments", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(ids.map((participant_id) => ({ caregiver_id: userId, participant_id }))),
    });
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !PUBLISHABLE_KEY || !SERVICE_KEY) return json(500, { error: "server_not_configured" });

  try {
    const caller = await callerFrom(request);
    if (!caller?.id) return json(401, { error: "unauthorized" });
    const admins = await adminRows();
    if (!admins.length) return json(403, { error: "admin_setup_required" });
    if (!admins.some((row) => row.user_id === caller.id)) return json(403, { error: "administrator_required" });

    const body = await request.json();
    if (body.action === "list") {
      const [users, participants, assignments, profiles] = await Promise.all([
        listAuthUsers(),
        serviceRequest(restQuery("carelink_participants", { select: "id,display_label", order: "display_label.asc" })),
        serviceRequest(restQuery("carelink_assignments", { select: "caregiver_id,participant_id" })),
        serviceRequest(restQuery("carelink_profiles", { select: "participant_id,photo_url,medical_notes,hr_min,hr_max,spo2_min,temp_min,temp_max" })),
      ]);
      const adminIds = new Set(admins.map((row) => row.user_id));
      const assigned = new Map<string, string[]>();
      for (const row of assignments) {
        const list = assigned.get(row.caregiver_id) ?? [];
        list.push(row.participant_id);
        assigned.set(row.caregiver_id, list);
      }
      return json(200, {
        users: users.map((user) => ({
          id: user.id,
          email: user.email ?? "",
          name: user.user_metadata?.full_name ?? user.user_metadata?.name ?? "",
          bannedUntil: user.banned_until ?? null,
          isAdmin: adminIds.has(user.id),
          participantIds: assigned.get(user.id) ?? [],
        })),
        participants,
        profiles,
      });
    }

    if (body.action === "update_profile") {
      const participantId = typeof body.participantId === "string" ? body.participantId : "";
      const photoUrl = typeof body.photoUrl === "string" ? body.photoUrl.trim() : "";
      const medicalNotes = typeof body.medicalNotes === "string" ? body.medicalNotes.trim() : "";
      const hrMin = profileNumber(body.hrMin, 30, 200, true);
      const hrMax = profileNumber(body.hrMax, 40, 220, true);
      const spo2Min = profileNumber(body.spo2Min, 70, 100, true);
      const tempMin = profileNumber(body.tempMin, 30, 42);
      const tempMax = profileNumber(body.tempMax, 30, 42);
      let photo: string | null = null;
      try {
        photo = photoUrl ? new URL(photoUrl).toString() : null;
      } catch {
        return json(400, { error: "invalid_profile" });
      }
      if (
        !participantId || photoUrl.length > 2048 || medicalNotes.length > 2000 || (photo && !photo.startsWith("https://")) ||
        hrMin === null || hrMax === null || hrMin >= hrMax || spo2Min === null ||
        tempMin === null || tempMax === null || tempMin >= tempMax
      ) {
        return json(400, { error: "invalid_profile" });
      }
      await assertParticipantsExist([participantId]);
      await serviceRequest("/rest/v1/carelink_profiles?on_conflict=participant_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{
          participant_id: participantId,
          photo_url: photo,
          medical_notes: medicalNotes || null,
          hr_min: hrMin,
          hr_max: hrMax,
          spo2_min: spo2Min,
          temp_min: tempMin,
          temp_max: tempMax,
          updated_at: new Date().toISOString(),
        }]),
      });
      return json(200, { success: true });
    }

    if (body.action === "create") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const ids = participantIds(body.participantIds);
      if (!email.includes("@") || !name || password.length < 8 || !ids) {
        return json(400, { error: "invalid_account" });
      }
      await assertParticipantsExist(ids);
      const created = await authAdminRequest("", "POST", {
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: name },
      });
      try {
        await replaceAssignments(created.id, ids);
      } catch (error) {
        await authAdminRequest("/" + created.id, "DELETE").catch(() => undefined);
        throw error;
      }
      return json(200, { success: true });
    }

    if (body.action === "update") {
      const userId = typeof body.userId === "string" ? body.userId : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const ids = participantIds(body.participantIds);
      const isActive = body.isActive === true;
      const password = typeof body.password === "string" ? body.password : "";
      if (!/^[0-9a-f-]{36}$/i.test(userId) || !name || !ids || (password && password.length < 8)) {
        return json(400, { error: "invalid_account" });
      }
      if (admins.some((row) => row.user_id === userId)) {
        return json(403, { error: "admin_account_locked" });
      }
      await assertParticipantsExist(ids);
      await authAdminRequest("/" + userId, "PUT", {
        user_metadata: { full_name: name },
        ban_duration: isActive ? "none" : "876000h",
        ...(password ? { password } : {}),
      });
      await replaceAssignments(userId, isActive ? ids : []);
      return json(200, { success: true });
    }

    return json(400, { error: "unknown_action" });
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_participant") {
      return json(400, { error: "invalid_participant" });
    }
    return json(500, { error: "account_operation_failed" });
  }
});
