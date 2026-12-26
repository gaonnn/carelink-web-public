import { randomUUID } from "node:crypto";
import { alerts } from "../drizzle/schema";
import { hashPassword } from "./auth";
import { getDb } from "./db";
import {
  createAccount,
  ensureProfile,
  getMeta,
  insertVital,
  listAccounts,
  setMeta,
  updateProfile,
} from "./store";

const SEED_VERSION = "onmaek-demo-v1";
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? "";

const PHOTO_PARK =
  "";
const PHOTO_LEE =
  "";

function mulberry32(seed: number) {
  let value = seed;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function seedPatientVitals(
  userId: number,
  options: { baseline: number; seed: number; anomaly: boolean },
): Promise<void> {
  const random = mulberry32(options.seed);
  const now = Date.now();
  const points = 96; // 24 hours at 15-minute intervals
  for (let index = points - 1; index >= 0; index -= 1) {
    const measuredAt = new Date(now - index * 15 * 60 * 1000);
    const wave = Math.sin((index / points) * Math.PI * 2) * 4;
    let heartRate = Math.round(options.baseline + wave + (random() - 0.5) * 7);
    let spo2 = Math.round(97 + (random() - 0.5) * 3);
    if (options.anomaly && index === 18) {
      heartRate = 128;
      spo2 = 90;
    }
    if (options.anomaly && index === 2) {
      heartRate = 121;
    }
    heartRate = Math.max(44, Math.min(142, heartRate));
    spo2 = Math.max(86, Math.min(100, spo2));
    const includeTemperature = index % 16 === 0;
    const temperature = includeTemperature
      ? Number((36.5 + (random() - 0.5) * 0.5).toFixed(1))
      : null;
    await insertVital({
      userId,
      heartRate,
      spo2,
      temperature,
      source: "demo",
      measuredAt,
    });
  }

  await insertVital({
    userId,
    temperature: options.anomaly ? 37.8 : 36.7,
    source: "manual",
    measuredAt: new Date(now - 20 * 60 * 1000),
  });
}

async function seedAlerts(parkId: number, leeId: number, adminId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const now = Date.now();
  await db.insert(alerts).values([
    {
      userId: parkId,
      type: "temperature",
      severity: "warning",
      title: "체온이 높아요",
      message:
        "입력한 체온이 37.8°C입니다. 기준(35.5–37.5°C)을 벗어났습니다. 다시 측정해 주세요.",
      value: "37.8°C",
      threshold: "35.5–37.5°C",
      status: "active",
      createdAt: new Date(now - 20 * 60 * 1000),
    },
    {
      userId: parkId,
      type: "spo2",
      severity: "critical",
      title: "산소포화도가 낮아요",
      message:
        "산소포화도가 89%로 기준(92%)보다 낮았습니다. 호흡 상태를 확인하고 필요 시 의료진과 상담하세요.",
      value: "89%",
      threshold: "92% 이상",
      status: "acknowledged",
      createdAt: new Date(now - 6 * 60 * 60 * 1000),
      acknowledgedAt: new Date(now - 5 * 60 * 60 * 1000),
      acknowledgedBy: adminId,
    },
    {
      userId: parkId,
      type: "heart_rate",
      severity: "warning",
      title: "심박수가 높아요",
      message:
        "심박수가 121bpm으로 기준(120bpm)을 넘었습니다. 잠시 안정을 취한 뒤 다시 확인해 주세요.",
      value: "121 bpm",
      threshold: "120 bpm 이하",
      status: "resolved",
      createdAt: new Date(now - 18 * 60 * 60 * 1000),
    },
    {
      userId: leeId,
      type: "spo2",
      severity: "warning",
      title: "산소포화도가 낮아요",
      message:
        "산소포화도가 91%로 기준(92%)보다 낮습니다. 호흡 상태를 확인하고 필요 시 의료진과 상담하세요.",
      value: "91%",
      threshold: "92% 이상",
      status: "active",
      createdAt: new Date(now - 12 * 60 * 1000),
    },
    {
      userId: leeId,
      type: "device",
      severity: "warning",
      title: "기기 연결을 확인해 주세요",
      message:
        "12분 이상 새 측정값이 들어오지 않았습니다. 밴드 착용 상태와 블루투스 연결을 확인해 주세요.",
      value: null,
      threshold: "10분",
      status: "acknowledged",
      createdAt: new Date(now - 2 * 60 * 60 * 1000),
      acknowledgedAt: new Date(now - 110 * 60 * 1000),
      acknowledgedBy: adminId,
    },
  ]);
}

async function createSeedAccounts(): Promise<void> {
  if (DEMO_PASSWORD.length < 16) throw new Error("Demo password missing");
  const passwordHash = hashPassword(DEMO_PASSWORD);

  const admin = await createAccount({
    openId: `local_${randomUUID()}`,
    name: "Example Admin",
    email: "admin@example.invalid",
    passwordHash,
    role: "admin",
  });

  const park = await createAccount({
    openId: `local_${randomUUID()}`,
    name: "Example Patient A",
    email: "patient@example.invalid",
    passwordHash,
    role: "patient",
    photoUrl: PHOTO_PARK,
  });
  await ensureProfile(park.id);
  await updateProfile(park.id, {
    medicalNotes: "Synthetic sample profile",
    deviceName: "Xiaomi Smart Band 11 Active",
    deviceId: null,
    dateOfBirth: null,
    emergencyContact: null,
    hrMin: 50,
    hrMax: 120,
    spo2Min: 92,
    tempMin: 35.5,
    tempMax: 37.5,
    staleMinutes: 10,
  });

  const lee = await createAccount({
    openId: `local_${randomUUID()}`,
    name: "Example Patient B",
    email: "patient2@example.invalid",
    passwordHash,
    role: "patient",
    photoUrl: PHOTO_LEE,
  });
  await ensureProfile(lee.id);
  await updateProfile(lee.id, {
    medicalNotes: "Synthetic sample profile",
    deviceName: "Xiaomi Smart Band 11 Active",
    deviceId: null,
    dateOfBirth: null,
    emergencyContact: null,
    hrMin: 55,
    hrMax: 115,
    spo2Min: 93,
    tempMin: 35.6,
    tempMax: 37.4,
    staleMinutes: 10,
  });

  await seedPatientVitals(park.id, { baseline: 76, seed: 11, anomaly: true });
  await seedPatientVitals(lee.id, { baseline: 71, seed: 27, anomaly: false });
  await seedAlerts(park.id, lee.id, admin.id);
}

export async function ensureSeed(): Promise<void> {
  const version = await getMeta("seed_version");
  if (version) return;

  const accounts = await listAccounts();
  if (accounts.length > 0) {
    await setMeta("seed_version", "existing");
    return;
  }

  try {
    await createSeedAccounts();
    await setMeta("seed_version", SEED_VERSION);
    console.log("[seed] demo accounts and vitals created");
  } catch (error) {
    console.error("[seed] failed", error);
  }
}
