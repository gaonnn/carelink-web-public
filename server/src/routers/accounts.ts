import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { hashPassword, revokeAllSessions, toPublicUser } from "../auth";
import {
  countActiveAdmins,
  createAccount,
  ensureProfile,
  getProfile,
  getUserByEmail,
  getUserById,
  listAccounts,
  updateAccount,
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

const profileSchema = z.object({
  medicalNotes: z.string().max(1000).nullable().optional(),
  deviceName: z.string().max(120).nullable().optional(),
  deviceId: z.string().max(120).nullable().optional(),
  dateOfBirth: z.string().max(20).nullable().optional(),
  emergencyContact: z.string().max(120).nullable().optional(),
  thresholds: thresholdSchema.optional(),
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

async function assertEmailAvailable(email: string, exceptId?: number): Promise<void> {
  const existing = await getUserByEmail(email);
  if (existing && existing.id !== exceptId) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "이미 사용 중인 이메일입니다.",
    });
  }
}

export const accountsRouter = router({
  list: adminProcedure.query(async () => {
    const accounts = await listAccounts();
    return Promise.all(
      accounts.map(async (user) => ({
        user,
        profile: user.role === "patient" ? await getProfile(user.id) : null,
      })),
    );
  }),

  create: adminProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(80),
        email: z.string().trim().email().max(320),
        password: z.string().min(8).max(200),
        role: z.enum(["admin", "patient"]),
        photoUrl: z.string().max(1000).nullable().optional(),
        medicalNotes: z.string().max(1000).nullable().optional(),
        deviceName: z.string().max(120).nullable().optional(),
        dateOfBirth: z.string().max(20).nullable().optional(),
        emergencyContact: z.string().max(120).nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const email = input.email.toLowerCase();
      await assertEmailAvailable(email);
      const user = await createAccount({
        openId: `local_${randomUUID()}`,
        name: input.name,
        email,
        passwordHash: hashPassword(input.password),
        role: input.role,
        photoUrl: input.photoUrl ?? null,
      });
      if (input.role === "patient") {
        await ensureProfile(user.id);
        await updateProfile(user.id, {
          ...(input.medicalNotes != null ? { medicalNotes: input.medicalNotes } : {}),
          ...(input.deviceName != null ? { deviceName: input.deviceName } : {}),
          ...(input.dateOfBirth != null ? { dateOfBirth: input.dateOfBirth } : {}),
          ...(input.emergencyContact != null ? { emergencyContact: input.emergencyContact } : {}),
        });
      }
      return { user: toPublicUser(user) };
    }),

  update: adminProcedure
    .input(
      z
        .object({
          id: z.number().int().positive(),
          name: z.string().trim().min(1).max(80).optional(),
          email: z.string().trim().email().max(320).optional(),
          photoUrl: z.string().max(1000).nullable().optional(),
          role: z.enum(["admin", "patient"]).optional(),
          isActive: z.boolean().optional(),
        })
        .merge(profileSchema),
    )
    .mutation(async ({ input, ctx }) => {
      const target = await getUserById(input.id);
      if (!target) {
        throw new TRPCError({ code: "NOT_FOUND", message: "계정을 찾을 수 없습니다." });
      }
      if (input.id === ctx.user.id && input.isActive === false) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "현재 로그인한 계정은 비활성화할 수 없습니다.",
        });
      }
      const nextRole = input.role ?? target.role;
      const nextActive = input.isActive ?? target.isActive;
      if (target.role === "admin" && target.isActive && (nextRole !== "admin" || !nextActive)) {
        const admins = await countActiveAdmins();
        if (admins <= 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "마지막 관리자 계정은 비활성화하거나 역할을 바꿀 수 없습니다.",
          });
        }
      }
      if (input.email) {
        await assertEmailAvailable(input.email.toLowerCase(), input.id);
      }

      await updateAccount(input.id, {
        ...(input.name != null ? { name: input.name } : {}),
        ...(input.email != null ? { email: input.email.toLowerCase() } : {}),
        ...(input.photoUrl !== undefined ? { photoUrl: input.photoUrl } : {}),
        ...(input.role != null ? { role: input.role } : {}),
        ...(input.isActive != null ? { isActive: input.isActive } : {}),
      });

      if (nextRole === "patient") {
        await ensureProfile(input.id);
        const { thresholds, ...profileFields } = input;
        await updateProfile(input.id, {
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
      }

      const updated = await getUserById(input.id);
      return { user: updated ? toPublicUser(updated) : null };
    }),

  resetPassword: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        newPassword: z.string().min(8).max(200),
      }),
    )
    .mutation(async ({ input }) => {
      const target = await getUserById(input.id);
      if (!target) {
        throw new TRPCError({ code: "NOT_FOUND", message: "계정을 찾을 수 없습니다." });
      }
      await updateAccount(input.id, { passwordHash: hashPassword(input.newPassword) });
      await revokeAllSessions(input.id);
      return { success: true } as const;
    }),
});
