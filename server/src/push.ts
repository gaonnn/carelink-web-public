import type { Alert } from "../drizzle/schema";
import { markAlertNotified, getAdminPushTokens, getPushTokensForUser, removePushToken } from "./store";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

type PushMessage = {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default";
  priority?: "default" | "normal" | "high";
  channelId?: string;
};

type PushTicket = {
  status?: "ok" | "error";
  message?: string;
  details?: { error?: string };
};

function isExpoPushToken(token: string): boolean {
  return /^ExponentPushToken\[.+\]$/.test(token) || /^ExpoPushToken\[.+\]$/.test(token);
}

async function sendMessages(messages: PushMessage[]): Promise<void> {
  const valid = messages.filter((message) => isExpoPushToken(message.to));
  if (valid.length === 0) return;

  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(valid),
    });
    if (!response.ok) {
      console.error("[push] Expo push service returned", response.status);
      return;
    }
    const result = (await response.json()) as { data?: PushTicket[] };
    const tickets = result.data ?? [];
    const invalid: string[] = [];
    tickets.forEach((ticket, index) => {
      if (ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
        const token = valid[index]?.to;
        if (token) invalid.push(token);
      }
    });
    await Promise.all(invalid.map((token) => removePushToken(token)));
  } catch (error) {
    console.error("[push] Failed to reach Expo push service", error);
  }
}

export async function notifyAlert(
  alert: Alert,
  patientName: string | null,
): Promise<void> {
  if (process.env.CARELINK_ENABLE_EXPO_PUSH !== "1") return;
  const [patientTokens, adminTokens] = await Promise.all([
    getPushTokensForUser(alert.userId),
    getAdminPushTokens(),
  ]);
  const tokens = Array.from(new Set([...patientTokens, ...adminTokens]));
  if (tokens.length === 0) return;

  const body =
    alert.severity === "critical"
      ? `${patientName ?? "환자"} · ${alert.message}`
      : `${patientName ?? "환자"} · ${alert.message}`;

  await sendMessages(
    tokens.map((token) => ({
      to: token,
      title: alert.title,
      body,
      data: {
        alertId: alert.id,
        userId: alert.userId,
        type: alert.type,
        severity: alert.severity,
        screen: "alerts",
      },
      sound: "default",
      priority: alert.severity === "critical" ? "high" : "default",
      channelId: "onmaek-alerts",
    })),
  );
  await markAlertNotified(alert.id);
}

export async function sendTestPush(
  userId: number,
  patientName: string | null,
): Promise<number> {
  if (process.env.CARELINK_ENABLE_EXPO_PUSH !== "1") return 0;
  const [patientTokens, adminTokens] = await Promise.all([
    getPushTokensForUser(userId),
    getAdminPushTokens(),
  ]);
  const tokens = Array.from(new Set([...patientTokens, ...adminTokens]));
  await sendMessages(
    tokens.map((token) => ({
      to: token,
      title: "온맥 · 테스트 알림",
      body: `${patientName ?? "환자"}의 모니터링 알림이 정상적으로 도착했습니다.`,
      data: { screen: "alerts", type: "system", severity: "info" },
      sound: "default",
      channelId: "onmaek-alerts",
    })),
  );
  return tokens.length;
}
