import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { createBridgeKey } from "../auth";
import { createAlert } from "../store";
import { notifyAlert } from "../push";
import { buildOverview } from "../overview";
import {
  getPatientRoster,
  getUserById,
  updateProfile,
} from "../store";

const thresholdSchema = z
  .object({
    hrMin: z.number().int().min(30).max(200),
    hrMax: z.number().int().min(40).max(220),
    spo2Min: z.number().int().min(70).max(100),
    tempMin: z.number().min(30).max(42),
    tempMax: z.number().min(30).max(42),
    staleMinutes: z.number().int().min(1).max(120),
  })
  .partial()
  .refine((value) => value.hrMin == null || value.hrMax == null || value.hrMin < value.hrMax, {
    message: "심박수 하한은 상한보다 낮아야 합니다.",
    path: ["hrMax"],
  })
  .refine((value) => value.tempMin == null || value.tempMax == null || value.tempMin < value.tempMax, {
    message: "체온 하한은 상한보다 낮아야 합니다.",
    path: ["tempMax"],
  });

function thresholdValues(input: Partial<z.infer<typeof thresholdSchema>> | undefined) {
  if (!input) return {};
  return {
    ...(input.hrMin != null ? { hrMin: input.hrMin } : {}),
    ...(input.hrMax != null ? { hrMax: input.hrMax } : {}),
    ...(input.spo2Min != null ? { spo2Min: input.spo2Min } : {}),
    ...(input.tempMin != null ? { tempMin: input.tempMin } : {}),
    ...(input.tempMax != null ? { tempMax: input.tempMax } : {}),
    ...(input.staleMinutes != null ? { staleMinutes: input.staleMinutes } : {}),
  };
}

export const patientsRouter = router({
  list: adminProcedure.query(async () => {
    return getPatientRoster();
  }),

  get: adminProcedure
    .input(z.object({ userId: z.number().int().positive() }))
    .query(async ({ input }) => {
      const user = await getUserById(input.userId);
      if (!user || user.role !== "patient") {
        throw new TRPCError({ code: "NOT_FOUND", message: "환자를 찾을 수 없습니다." });
      }
      const overview = await buildOverview(input.userId, 24);
      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          photoUrl: user.photoUrl,
          isActive: user.isActive,
          lastSignedIn: user.lastSignedIn,
        },
        ...overview,
      };
    }),

  update: adminProcedure
    .input(
      z.object({
        userId: z.number().int().positive(),
        medicalNotes: z.string().max(1000).nullable().optional(),
        deviceName: z.string().max(120).nullable().optional(),
        deviceId: z.string().max(120).nullable().optional(),
        dateOfBirth: z.string().max(20).nullable().optional(),
        emergencyContact: z.string().max(120).nullable().optional(),
        thresholds: thresholdSchema.optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const user = await getUserById(input.userId);
      if (!user || user.role !== "patient") {
        throw new TRPCError({ code: "NOT_FOUND", message: "환자를 찾을 수 없습니다." });
      }
      const { thresholds, ...profileFields } = input;
      await updateProfile(input.userId, {
        ...(profileFields.medicalNotes !== undefined
          ? { medicalNotes: profileFields.medicalNotes }
          : {}),
        ...(profileFields.deviceName !== undefined
          ? { deviceName: profileFields.deviceName ?? "Xiaomi Smart Band 11 Active" }
          : {}),
        ...(profileFields.deviceId !== undefined ? { deviceId: profileFields.deviceId } : {}),
        ...(profileFields.dateOfBirth !== undefined
          ? { dateOfBirth: profileFields.dateOfBirth }
          : {}),
        ...(profileFields.emergencyContact !== undefined
          ? { emergencyContact: profileFields.emergencyContact }
          : {}),
        ...thresholdValues(thresholds),
      });
      return { success: true } as const;
    }),

  rotateBridgeKey: adminProcedure
    .input(z.object({ userId: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const user = await getUserById(input.userId);
      if (!user || user.role !== "patient") {
        throw new TRPCError({ code: "NOT_FOUND", message: "환자를 찾을 수 없습니다." });
      }
      const key = createBridgeKey();
      await updateProfile(input.userId, {
        bridgeKeyHash: key.hash,
        bridgeKeyPrefix: key.prefix,
        bridgeKeyCreatedAt: new Date(),
      });
      return { key: key.key, prefix: key.prefix, createdAt: new Date() };
    }),

  sendTestAlert: adminProcedure
    .input(z.object({ userId: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const user = await getUserById(input.userId);
      if (!user || user.role !== "patient") {
        throw new TRPCError({ code: "NOT_FOUND", message: "환자를 찾을 수 없습니다." });
      }
      const alert = await createAlert({
        userId: input.userId,
        type: "system",
        severity: "info",
        title: "온맥 · 테스트 알림",
        message: `${user.name ?? "환자"}의 모니터링 알림이 정상적으로 도착했습니다.`,
        value: null,
        threshold: null,
      });
      await notifyAlert(alert, user.name);
      return { alert };
    }),
});
