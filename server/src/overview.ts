import type { Alert, Vital } from "../drizzle/schema";
import {
  countActiveAlerts,
  ensureProfile,
  getLatestTemperature,
  getLatestVital,
  getRecentAlerts,
  getVitalStatsSince,
  getVitalsTrendSince,
  toPublicProfile,
  type PublicPatientProfile,
} from "./store";

export type VitalStats = {
  heartRate: { avg: number | null; min: number | null; max: number | null; count: number };
  spo2: { avg: number | null; min: number | null; max: number | null; count: number };
};

export type Overview = {
  profile: PublicPatientProfile;
  latest: Vital | null;
  latestTemperature: Vital | null;
  activeAlerts: number;
  alerts: Alert[];
  history: Vital[];
  stats: VitalStats;
};

function round(value: number | null): number | null {
  return value == null ? null : Math.round(value * 10) / 10;
}

export async function buildOverview(userId: number, hours = 24): Promise<Overview> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const [profile, latest, latestTemperature, activeAlerts, alerts, history, stats] =
    await Promise.all([
      ensureProfile(userId),
      getLatestVital(userId),
      getLatestTemperature(userId),
      countActiveAlerts(userId),
      getRecentAlerts(userId, 20),
      getVitalsTrendSince(userId, since),
      getVitalStatsSince(userId, since),
    ]);

  return {
    profile: toPublicProfile(profile),
    latest,
    latestTemperature,
    activeAlerts,
    alerts,
    history,
    stats: {
      heartRate: {
        avg: round(stats.heartRate.avg),
        min: stats.heartRate.min,
        max: stats.heartRate.max,
        count: stats.heartRate.count,
      },
      spo2: {
        avg: round(stats.spo2.avg),
        min: stats.spo2.min,
        max: stats.spo2.max,
        count: stats.spo2.count,
      },
    },
  };
}
