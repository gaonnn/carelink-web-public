import type { Alert, PatientProfile } from "../drizzle/schema";
import {
  createAlert,
  ensureProfile,
  hasRecentAlert,
  resolveActiveAlerts,
} from "./store";
import { notifyAlert } from "./push";

export const ALERT_COOLDOWN_MINUTES = 10;
const STREAK_WINDOW_MS = 15 * 60 * 1000;
const REQUIRED_CONSECUTIVE = 2;

type Reading = {
  userId: number;
  patientName?: string | null;
  heartRate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  source: "demo" | "ble" | "health" | "manual" | "bridge";
};

type Streak = { count: number; lastAt: number };
const streaks = new Map<string, Streak>();

function registerStreak(userId: number, type: string, isOutOfRange: boolean): boolean {
  const key = `${userId}:${type}`;
  const now = Date.now();
  if (!isOutOfRange) {
    streaks.delete(key);
    return false;
  }
  const previous = streaks.get(key);
  if (!previous || now - previous.lastAt > STREAK_WINDOW_MS) {
    streaks.set(key, { count: 1, lastAt: now });
    return false;
  }
  const next = { count: previous.count + 1, lastAt: now };
  streaks.set(key, next);
  if (next.count >= REQUIRED_CONSECUTIVE) {
    streaks.delete(key);
    return true;
  }
  return false;
}

function severityForHeartRate(value: number, profile: PatientProfile): "critical" | "warning" {
  return value >= Math.max(130, profile.hrMax + 10) || value <= Math.min(40, profile.hrMin - 10)
    ? "critical"
    : "warning";
}

function severityForSpo2(value: number): "critical" | "warning" {
  return value < 90 ? "critical" : "warning";
}

function severityForTemperature(value: number, profile: PatientProfile): "critical" | "warning" {
  return value >= Math.max(38.5, profile.tempMax + 0.5) || value <= Math.min(35, profile.tempMin - 0.5)
    ? "critical"
    : "warning";
}

async function emit(
  reading: Reading,
  alert: Omit<Parameters<typeof createAlert>[0], "userId">,
): Promise<Alert | null> {
  if (await hasRecentAlert(reading.userId, alert.type, ALERT_COOLDOWN_MINUTES)) {
    return null;
  }
  const created = await createAlert({ ...alert, userId: reading.userId });
  await notifyAlert(created, reading.patientName ?? null);
  return created;
}

export async function evaluateReading(reading: Reading): Promise<{
  created: Alert[];
  resolved: string[];
}> {
  const profile = await ensureProfile(reading.userId);
  const created: Alert[] = [];
  const resolved: string[] = [];

  if (reading.heartRate != null) {
    const value = reading.heartRate;
    const high = value > profile.hrMax;
    const low = value < profile.hrMin;
    if (high || low) {
      const shouldAlert = registerStreak(reading.userId, "heart_rate", true);
      if (shouldAlert) {
        const alert = await emit(reading, {
          type: "heart_rate",
          severity: severityForHeartRate(value, profile),
          title: high ? "심박수가 높아요" : "심박수가 낮아요",
          message: high
            ? `심박수가 ${value}bpm으로 기준(${profile.hrMax}bpm)을 넘었습니다. 잠시 안정을 취한 뒤 다시 확인해 주세요.`
            : `심박수가 ${value}bpm으로 기준(${profile.hrMin}bpm)보다 낮습니다. 상태를 확인해 주세요.`,
          value: `${value} bpm`,
          threshold: high ? `${profile.hrMax} bpm 이하` : `${profile.hrMin} bpm 이상`,
        });
        if (alert) created.push(alert);
      }
    } else {
      registerStreak(reading.userId, "heart_rate", false);
      await resolveActiveAlerts(reading.userId, "heart_rate");
      resolved.push("heart_rate");
    }
  }

  if (reading.spo2 != null) {
    const value = reading.spo2;
    if (value < profile.spo2Min) {
      const shouldAlert = registerStreak(reading.userId, "spo2", true);
      if (shouldAlert) {
        const alert = await emit(reading, {
          type: "spo2",
          severity: severityForSpo2(value),
          title: "산소포화도가 낮아요",
          message: `산소포화도가 ${value}%로 기준(${profile.spo2Min}%)보다 낮습니다. 호흡 상태를 확인하고 필요 시 의료진과 상담하세요.`,
          value: `${value}%`,
          threshold: `${profile.spo2Min}% 이상`,
        });
        if (alert) created.push(alert);
      }
    } else {
      registerStreak(reading.userId, "spo2", false);
      await resolveActiveAlerts(reading.userId, "spo2");
      resolved.push("spo2");
    }
  }

  if (reading.temperature != null) {
    const value = reading.temperature;
    const high = value > profile.tempMax;
    const low = value < profile.tempMin;
    if (high || low) {
      const alert = await emit(reading, {
        type: "temperature",
        severity: severityForTemperature(value, profile),
        title: high ? "체온이 높아요" : "체온이 낮아요",
        message: `입력한 체온이 ${value.toFixed(1)}°C입니다. 기준(${profile.tempMin.toFixed(1)}–${profile.tempMax.toFixed(1)}°C)을 벗어났습니다. 다시 측정해 주세요.`,
        value: `${value.toFixed(1)}°C`,
        threshold: `${profile.tempMin.toFixed(1)}–${profile.tempMax.toFixed(1)}°C`,
      });
      if (alert) created.push(alert);
    } else {
      await resolveActiveAlerts(reading.userId, "temperature");
      resolved.push("temperature");
    }
  }

  return { created, resolved };
}

export async function createDeviceAlert(
  userId: number,
  patientName: string | null,
  minutes: number,
): Promise<Alert | null> {
  const profile = await ensureProfile(userId);
  if (await hasRecentAlert(userId, "device", Math.max(minutes, ALERT_COOLDOWN_MINUTES))) {
    return null;
  }
  const created = await createAlert({
    userId,
    type: "device",
    severity: "warning",
    title: "기기 연결을 확인해 주세요",
    message: `${minutes}분 이상 새 측정값이 들어오지 않았습니다. 밴드 착용 상태와 블루투스 연결을 확인해 주세요.`,
    value: null,
    threshold: `${profile.staleMinutes}분`,
  });
  await notifyAlert(created, patientName);
  return created;
}
