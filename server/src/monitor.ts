import { createDeviceAlert } from "./alert-engine";
import { getPatientRoster, hasDeviceAlertSince } from "./store";

let timer: NodeJS.Timeout | null = null;
// One device alert per outage episode: cleared as soon as a fresh reading arrives.
const notifiedOutages = new Set<number>();

export async function checkStalePatients(): Promise<void> {
  const roster = await getPatientRoster();
  const now = Date.now();
  for (const patient of roster) {
    if (!patient.latest) continue;
    const ageMinutes = (now - new Date(patient.latest.measuredAt).getTime()) / 60000;
    if (ageMinutes >= patient.profile.staleMinutes) {
      if (notifiedOutages.has(patient.user.id)) continue;
      if (await hasDeviceAlertSince(patient.user.id, new Date(patient.latest.measuredAt))) {
        notifiedOutages.add(patient.user.id);
        continue;
      }
      const created = await createDeviceAlert(
        patient.user.id,
        patient.user.name,
        Math.round(ageMinutes),
      );
      if (created) notifiedOutages.add(patient.user.id);
    } else {
      notifiedOutages.delete(patient.user.id);
    }
  }
}

export function startDeviceMonitor(): void {
  if (timer) return;
  timer = setInterval(() => {
    void checkStalePatients().catch((error) => {
      console.error("[monitor] stale check failed", error);
    });
  }, 60_000);
  timer.unref?.();
}
