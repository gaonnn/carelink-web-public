import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import {
  acknowledgeAlert,
  countActiveAlerts,
  getAllAlerts,
  getAlertById,
  getRecentAlerts,
} from "../store";

export const alertsRouter = router({
  mine: protectedProcedure.query(async ({ ctx }) => {
    return getRecentAlerts(ctx.user.id, 100);
  }),

  all: adminProcedure.query(async () => {
    return getAllAlerts(200);
  }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    return { count: await countActiveAlerts(ctx.user.id) };
  }),

  acknowledge: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const alert = await getAlertById(input.id);
      if (!alert) {
        throw new TRPCError({ code: "NOT_FOUND", message: "알림을 찾을 수 없습니다." });
      }
      if (alert.userId !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "이 알림을 확인할 권한이 없습니다." });
      }
      const updated = await acknowledgeAlert(input.id, ctx.user.id);
      return { alert: updated };
    }),
});
