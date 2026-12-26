import {
  boolean,
  double,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Core account table.
 * The starter's OAuth columns are kept for compatibility, but ONMAEK accounts use
 * email + password issued by an administrator. `openId` holds a local synthetic id.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }).unique(),
  passwordHash: text("passwordHash"),
  loginMethod: varchar("loginMethod", { length: 64 }).default("password"),
  role: mysqlEnum("role", ["admin", "patient"]).default("patient").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  photoUrl: text("photoUrl"),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/** Opaque bearer sessions. Only a SHA-256 hash of the token is stored. */
export const sessions = mysqlTable(
  "sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expiresAt").notNull(),
    lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)],
);

/** Patient-specific details, alert thresholds, device name and bridge credentials. */
export const patientProfiles = mysqlTable("patient_profiles", {
  userId: int("userId").primaryKey(),
  medicalNotes: text("medicalNotes"),
  deviceName: varchar("deviceName", { length: 120 })
    .default("Xiaomi Smart Band 11 Active")
    .notNull(),
  deviceId: varchar("deviceId", { length: 120 }),
  dateOfBirth: varchar("dateOfBirth", { length: 20 }),
  emergencyContact: varchar("emergencyContact", { length: 120 }),
  hrMin: int("hrMin").default(50).notNull(),
  hrMax: int("hrMax").default(120).notNull(),
  spo2Min: int("spo2Min").default(92).notNull(),
  tempMin: double("tempMin").default(35.5).notNull(),
  tempMax: double("tempMax").default(37.5).notNull(),
  staleMinutes: int("staleMinutes").default(10).notNull(),
  bridgeKeyHash: varchar("bridgeKeyHash", { length: 64 }),
  bridgeKeyPrefix: varchar("bridgeKeyPrefix", { length: 12 }),
  bridgeKeyCreatedAt: timestamp("bridgeKeyCreatedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PatientProfile = typeof patientProfiles.$inferSelect;
export type InsertPatientProfile = typeof patientProfiles.$inferInsert;

export const VITAL_SOURCES = ["demo", "ble", "health", "manual", "bridge"] as const;
export type VitalSource = (typeof VITAL_SOURCES)[number];

/** Time-series biometric readings. Temperature may be null on band readings. */
export const vitals = mysqlTable(
  "vitals",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    heartRate: int("heartRate"),
    spo2: int("spo2"),
    temperature: double("temperature"),
    source: mysqlEnum("source", VITAL_SOURCES).default("demo").notNull(),
    measuredAt: timestamp("measuredAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("vitals_user_time_idx").on(table.userId, table.measuredAt),
    index("vitals_time_idx").on(table.measuredAt),
  ],
);

export type Vital = typeof vitals.$inferSelect;
export type InsertVital = typeof vitals.$inferInsert;

export const ALERT_TYPES = [
  "heart_rate",
  "spo2",
  "temperature",
  "device",
  "system",
] as const;
export const ALERT_SEVERITIES = ["critical", "warning", "info"] as const;
export const ALERT_STATUSES = ["active", "acknowledged", "resolved"] as const;

export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export const alerts = mysqlTable(
  "alerts",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    type: mysqlEnum("type", ALERT_TYPES).notNull(),
    severity: mysqlEnum("severity", ALERT_SEVERITIES).default("warning").notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    message: text("message").notNull(),
    value: varchar("value", { length: 40 }),
    threshold: varchar("threshold", { length: 80 }),
    status: mysqlEnum("status", ALERT_STATUSES).default("active").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    acknowledgedAt: timestamp("acknowledgedAt"),
    acknowledgedBy: int("acknowledgedBy"),
    notifiedAt: timestamp("notifiedAt"),
  },
  (table) => [
    index("alerts_user_time_idx").on(table.userId, table.createdAt),
    index("alerts_status_idx").on(table.status),
  ],
);

export type Alert = typeof alerts.$inferSelect;
export type InsertAlert = typeof alerts.$inferInsert;

/** Expo push tokens registered by native development/production builds. */
export const pushTokens = mysqlTable(
  "push_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    token: varchar("token", { length: 255 }).notNull().unique(),
    platform: varchar("platform", { length: 20 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("push_tokens_user_idx").on(table.userId)],
);

export type PushToken = typeof pushTokens.$inferSelect;

/** Small key/value table for one-time seed bookkeeping. */
export const appMeta = mysqlTable("app_meta", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
