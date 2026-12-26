import { and, asc, desc, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  alerts,
  appMeta,
  patientProfiles,
  pushTokens,
  users,
  vitals,
  type Alert,
  type AlertStatus,
  type AlertType,
  type PatientProfile,
  type User,
  type Vital,
} from "../drizzle/schema";
import { getDb } from "./db";
import { toPublicUser, type PublicUser } from "./auth";

export const DEFAULT_PROFILE = {
  medicalNotes: "특이사항 없음",
  deviceName: "Xiaomi Smart Band 11 Active",
  deviceId: null as string | null,
  dateOfBirth: null as string | null,
  emergencyContact: null as string | null,
  hrMin: 50,
  hrMax: 120,
  spo2Min: 92,
  tempMin: 35.5,
  tempMax: 37.5,
  staleMinutes: 10,
};

export type ProfileValues = Partial<Omit<PatientProfile, "userId" | "updatedAt">>;
export type PublicPatientProfile = Omit<PatientProfile, "bridgeKeyHash">;

export function toPublicProfile(profile: PatientProfile): PublicPatientProfile {
  const copy = { ...profile };
  delete (copy as Partial<PatientProfile>).bridgeKeyHash;
  return copy;
}

export async function getUserById(id: number): Promise<User | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0];
}

export async function getUserByEmail(email: string): Promise<User | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return rows[0];
}

export async function listAccounts(): Promise<PublicUser[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(users).orderBy(desc(users.createdAt));
  return rows.map(toPublicUser);
}

export async function countActiveAdmins(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  return Number(rows[0]?.count ?? 0);
}

export async function createAccount(values: {
  openId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: "admin" | "patient";
  photoUrl?: string | null;
}): Promise<User> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const result = await db.insert(users).values({
    openId: values.openId,
    name: values.name,
    email: values.email,
    passwordHash: values.passwordHash,
    loginMethod: "password",
    role: values.role,
    photoUrl: values.photoUrl ?? null,
    lastSignedIn: new Date(),
  });
  const id = Number(result[0].insertId);
  const user = await getUserById(id);
  if (!user) throw new Error("Account creation failed");
  return user;
}

export async function updateAccount(
  id: number,
  values: Partial<{
    name: string;
    email: string;
    photoUrl: string | null;
    role: "admin" | "patient";
    isActive: boolean;
    passwordHash: string;
    lastSignedIn: Date;
  }>,
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set(values).where(eq(users.id, id));
}

async function getProfileRecord(userId: number): Promise<PatientProfile | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getProfile(userId: number): Promise<PublicPatientProfile | null> {
  const profile = await getProfileRecord(userId);
  return profile ? toPublicProfile(profile) : null;
}

export async function ensureProfile(userId: number): Promise<PatientProfile> {
  const existing = await getProfileRecord(userId);
  if (existing) return existing;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.insert(patientProfiles).values({ userId, ...DEFAULT_PROFILE });
  const created = await getProfileRecord(userId);
  if (!created) throw new Error("Profile creation failed");
  return created;
}

export async function updateProfile(userId: number, values: ProfileValues): Promise<void> {
  const db = await getDb();
  if (!db) return;
  if (Object.keys(values).length === 0) return;
  await ensureProfile(userId);
  await db.update(patientProfiles).set(values).where(eq(patientProfiles.userId, userId));
}

export async function getLatestVital(userId: number): Promise<Vital | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(vitals)
    .where(
      and(
        eq(vitals.userId, userId),
        or(isNotNull(vitals.heartRate), isNotNull(vitals.spo2)),
      ),
    )
    .orderBy(desc(vitals.measuredAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function getLatestTemperature(userId: number): Promise<Vital | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(vitals)
    .where(and(eq(vitals.userId, userId), sql`${vitals.temperature} is not null`))
    .orderBy(desc(vitals.measuredAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function getVitalsSince(userId: number, since: Date): Promise<Vital[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(vitals)
    .where(and(eq(vitals.userId, userId), gte(vitals.measuredAt, since)))
    .orderBy(desc(vitals.measuredAt))
    .limit(3000)
    .then((rows) => rows.reverse());
}

/** Five-minute averages keep a 24-hour trend small enough for 5s polling. */
export async function getVitalsTrendSince(userId: number, since: Date): Promise<Vital[]> {
  const db = await getDb();
  if (!db) return [];
  const bucketSeconds = sql.raw("300");
  const bucket = sql<Date>`from_unixtime(floor(unix_timestamp(${vitals.measuredAt}) / ${bucketSeconds}) * ${bucketSeconds})`;
  const rows = await db
    .select({
      id: sql<number>`min(${vitals.id})`,
      userId: sql<number>`min(${vitals.userId})`,
      heartRate: sql<number | null>`round(avg(${vitals.heartRate}))`,
      spo2: sql<number | null>`round(avg(${vitals.spo2}))`,
      temperature: sql<number | null>`round(avg(${vitals.temperature}), 1)`,
      source: sql<Vital["source"]>`min(${vitals.source})`,
      measuredAt: sql<Date>`min(${bucket})`,
      createdAt: sql<Date>`min(${vitals.createdAt})`,
    })
    .from(vitals)
    .where(and(eq(vitals.userId, userId), gte(vitals.measuredAt, since)))
    .groupBy(bucket, vitals.userId)
    .orderBy(bucket);
  return rows.map((row) => ({
    id: Number(row.id),
    userId: Number(row.userId),
    heartRate: row.heartRate == null ? null : Number(row.heartRate),
    spo2: row.spo2 == null ? null : Number(row.spo2),
    temperature: row.temperature == null ? null : Number(row.temperature),
    source: row.source,
    measuredAt: new Date(row.measuredAt),
    createdAt: new Date(row.createdAt),
  }));
}

export async function getVitalStatsSince(
  userId: number,
  since: Date,
): Promise<{
  heartRate: { avg: number | null; min: number | null; max: number | null; count: number };
  spo2: { avg: number | null; min: number | null; max: number | null; count: number };
}> {
  const db = await getDb();
  if (!db) {
    return {
      heartRate: { avg: null, min: null, max: null, count: 0 },
      spo2: { avg: null, min: null, max: null, count: 0 },
    };
  }
  const rows = await db
    .select({
      hrAvg: sql<number | null>`avg(${vitals.heartRate})`,
      hrMin: sql<number | null>`min(${vitals.heartRate})`,
      hrMax: sql<number | null>`max(${vitals.heartRate})`,
      hrCount: sql<number>`count(${vitals.heartRate})`,
      spo2Avg: sql<number | null>`avg(${vitals.spo2})`,
      spo2Min: sql<number | null>`min(${vitals.spo2})`,
      spo2Max: sql<number | null>`max(${vitals.spo2})`,
      spo2Count: sql<number>`count(${vitals.spo2})`,
    })
    .from(vitals)
    .where(and(eq(vitals.userId, userId), gte(vitals.measuredAt, since)));
  const row = rows[0];
  const number = (value: number | null | undefined) =>
    value == null ? null : Number(value);
  return {
    heartRate: {
      avg: number(row?.hrAvg),
      min: number(row?.hrMin),
      max: number(row?.hrMax),
      count: Number(row?.hrCount ?? 0),
    },
    spo2: {
      avg: number(row?.spo2Avg),
      min: number(row?.spo2Min),
      max: number(row?.spo2Max),
      count: Number(row?.spo2Count ?? 0),
    },
  };
}

export async function insertVital(values: {
  userId: number;
  heartRate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  source: "demo" | "ble" | "health" | "manual" | "bridge";
  measuredAt: Date;
}): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const result = await db.insert(vitals).values({
    userId: values.userId,
    heartRate: values.heartRate ?? null,
    spo2: values.spo2 ?? null,
    temperature: values.temperature ?? null,
    source: values.source,
    measuredAt: values.measuredAt,
  });
  return Number(result[0].insertId);
}

export async function getRecentAlerts(userId: number, limit = 50): Promise<Alert[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(alerts)
    .where(eq(alerts.userId, userId))
    .orderBy(desc(alerts.createdAt))
    .limit(limit);
}

export async function getAlertById(id: number): Promise<Alert | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(alerts).where(eq(alerts.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function getActiveAlerts(userId: number): Promise<Alert[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(alerts)
    .where(and(eq(alerts.userId, userId), eq(alerts.status, "active")))
    .orderBy(desc(alerts.createdAt));
}

export async function getAllAlerts(limit = 100): Promise<
  Array<Alert & { patientName: string | null }>
> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ alert: alerts, patientName: users.name })
    .from(alerts)
    .innerJoin(users, eq(users.id, alerts.userId))
    .orderBy(desc(alerts.createdAt))
    .limit(limit);
  return rows.map((row) => ({ ...row.alert, patientName: row.patientName }));
}

export async function countActiveAlerts(userId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(alerts)
    .where(and(eq(alerts.userId, userId), eq(alerts.status, "active")));
  return Number(rows[0]?.count ?? 0);
}

export async function hasRecentAlert(
  userId: number,
  type: AlertType,
  minutes: number,
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const since = new Date(Date.now() - minutes * 60 * 1000);
  const rows = await db
    .select({ id: alerts.id })
    .from(alerts)
    .where(
      and(
        eq(alerts.userId, userId),
        eq(alerts.type, type),
        gte(alerts.createdAt, since),
        inArray(alerts.status, ["active", "acknowledged"] as AlertStatus[]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function hasDeviceAlertSince(userId: number, since: Date): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select({ id: alerts.id })
    .from(alerts)
    .where(
      and(
        eq(alerts.userId, userId),
        eq(alerts.type, "device"),
        gte(alerts.createdAt, since),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function createAlert(values: {
  userId: number;
  type: AlertType;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  value?: string | null;
  threshold?: string | null;
}): Promise<Alert> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const result = await db.insert(alerts).values({
    userId: values.userId,
    type: values.type,
    severity: values.severity,
    title: values.title,
    message: values.message,
    value: values.value ?? null,
    threshold: values.threshold ?? null,
  });
  const id = Number(result[0].insertId);
  const rows = await db.select().from(alerts).where(eq(alerts.id, id)).limit(1);
  if (!rows[0]) throw new Error("Alert creation failed");
  return rows[0];
}

export async function acknowledgeAlert(id: number, adminId: number): Promise<Alert | null> {
  const db = await getDb();
  if (!db) return null;
  await db
    .update(alerts)
    .set({ status: "acknowledged", acknowledgedAt: new Date(), acknowledgedBy: adminId })
    .where(eq(alerts.id, id));
  const rows = await db.select().from(alerts).where(eq(alerts.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function resolveActiveAlerts(userId: number, type: AlertType): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .update(alerts)
    .set({ status: "resolved" })
    .where(and(eq(alerts.userId, userId), eq(alerts.type, type), eq(alerts.status, "active")));
}

export async function markAlertNotified(id: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(alerts).set({ notifiedAt: new Date() }).where(eq(alerts.id, id));
}

export async function savePushToken(values: {
  userId: number;
  token: string;
  platform: string;
}): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .insert(pushTokens)
    .values({ userId: values.userId, token: values.token, platform: values.platform })
    .onDuplicateKeyUpdate({
      set: { userId: values.userId, platform: values.platform, updatedAt: new Date() },
    });
}

export async function removePushToken(token: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete(pushTokens).where(eq(pushTokens.token, token));
}

export async function getPushTokenOwner(token: string): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ userId: pushTokens.userId })
    .from(pushTokens)
    .where(eq(pushTokens.token, token))
    .limit(1);
  return rows[0]?.userId ?? null;
}

export async function getPushTokensForUser(userId: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ token: pushTokens.token })
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId));
  return rows.map((row) => row.token);
}

export async function getAdminPushTokens(): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ token: pushTokens.token })
    .from(pushTokens)
    .innerJoin(users, eq(users.id, pushTokens.userId))
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  return rows.map((row) => row.token);
}

export async function getPatientRoster(): Promise<
  Array<{
    user: PublicUser;
    profile: PublicPatientProfile;
    latest: Vital | null;
    latestTemperature: Vital | null;
    activeAlerts: number;
  }>
> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.role, "patient"), eq(users.isActive, true)))
    .orderBy(asc(users.name));

  return Promise.all(
    rows.map(async (user) => {
      const [profile, latest, latestTemperature, activeAlerts] = await Promise.all([
        ensureProfile(user.id),
        getLatestVital(user.id),
        getLatestTemperature(user.id),
        countActiveAlerts(user.id),
      ]);
      return {
        user: toPublicUser(user),
        profile: toPublicProfile(profile),
        latest,
        latestTemperature,
        activeAlerts,
      };
    }),
  );
}

export async function getBridgeAccountByKeyHash(hash: string): Promise<{
  user: User;
  profile: PatientProfile;
} | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ user: users, profile: patientProfiles })
    .from(patientProfiles)
    .innerJoin(users, eq(users.id, patientProfiles.userId))
    .where(and(eq(patientProfiles.bridgeKeyHash, hash), eq(users.isActive, true)))
    .limit(1);
  return rows[0] ?? null;
}

export async function getMeta(key: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(appMeta).where(eq(appMeta.key, key)).limit(1);
  return rows[0]?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .insert(appMeta)
    .values({ key, value })
    .onDuplicateKeyUpdate({ set: { value, updatedAt: new Date() } });
}
