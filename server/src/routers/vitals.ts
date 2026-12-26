import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { evaluateReading } from "../alert-engine";
import { buildOverview } from "../overview";
import { insertVital } from "../store";

const readingSchema = z.object({
  heartRate: z.number().int().min(20).max(250).nullable().optional(),
  spo2: z.number().int().min(50).max(100).nullable().optional(),
  temperature: z.number().min(30).max(45).nullable().optional(),
  measuredAt: z.string().max(40).optional(),
  source: z.enum(["demo", "ble", "health", "bridge"]).optional(),
});

function parseMeasuredAt(value: string | undefined): Date {
  if (!value) return new Date();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return new Date();
  const now = Date.now();
  if (parsed.getTime() > now + 60_000) return new Date();
  if (parsed.getTime() < now - 7 * 24 * 60 * 60 * 1000) return new Date(now - 7 * 24 * 60 * 60 * 1000);
  return parsed;
}

function assertPatient(user: { id: number; role: "admin" | "patient" }) {
  if (user.role !== "patient") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "환자 계정에서만 생체 데이터를 기록할 수 있습니다.",
    });
  }
}

export const vitalsRouter = router({
  ingest: protectedProcedure
    .input(z.object({ readings: z.array(readingSchema).min(1).max(30) }))
    .mutation(async ({ input, ctx }) => {
      assertPatient(ctx.user);
      let accepted = 0;
      const alerts = [];
      for (const reading of input.readings) {
        if (
          reading.heartRate == null &&
          reading.spo2 == null &&
          reading.temperature == null
        ) {
          continue;
        }
        const measuredAt = parseMeasuredAt(reading.measuredAt);
        await insertVital({
          userId: ctx.user.id,
          heartRate: reading.heartRate ?? null,
          spo2: reading.spo2 ?? null,
          temperature: reading.temperature ?? null,
          source: reading.source ?? "demo",
          measuredAt,
        });
        const result = await evaluateReading({
          userId: ctx.user.id,
          patientName: ctx.user.name,
          heartRate: reading.heartRate,
          spo2: reading.spo2,
          temperature: reading.temperature,
          source: reading.source ?? "demo",
        });
        alerts.push(...result.created);
        accepted += 1;
      }
      return { accepted, alerts };
    }),

  temperature: protectedProcedure
    .input(
      z.object({
        value: z.number().min(30).max(45),
        measuredAt: z.string().max(40).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      assertPatient(ctx.user);
      const measuredAt = parseMeasuredAt(input.measuredAt);
      await insertVital({
        userId: ctx.user.id,
        temperature: input.value,
        source: "manual",
        measuredAt,
      });
      const result = await evaluateReading({
        userId: ctx.user.id,
        patientName: ctx.user.name,
        temperature: input.value,
        source: "manual",
      });
      return { alert: result.created[0] ?? null };
    }),

  overview: protectedProcedure
    .input(
      z
        .object({
          userId: z.number().int().positive().optional(),
          hours: z.number().int().min(1).max(168).optional(),
        })
        .optional(),
    )
    .query(async ({ input, ctx }) => {
      const targetId = input?.userId ?? ctx.user.id;
      if (targetId !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "다른 환자를 조회할 권한이 없습니다." });
      }
      return buildOverview(targetId, input?.hours ?? 24);
    }),
});
