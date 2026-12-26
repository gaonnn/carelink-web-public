import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  getPushTokenOwner,
  getPushTokensForUser,
  removePushToken,
  savePushToken,
} from "../store";

export const pushRouter = router({
  register: protectedProcedure
    .input(
      z.object({
        token: z.string().min(10).max(255),
        platform: z.enum(["ios", "android", "web"]),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (!/^(ExponentPushToken|ExpoPushToken)\[.+\]$/.test(input.token)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "유효한 Expo 푸시 토큰이 아닙니다.",
        });
      }
      await savePushToken({
        userId: ctx.user.id,
        token: input.token,
        platform: input.platform,
      });
      return { success: true } as const;
    }),

  unregister: protectedProcedure
    .input(z.object({ token: z.string().min(1).max(255) }))
    .mutation(async ({ input, ctx }) => {
      const owner = await getPushTokenOwner(input.token);
      if (owner === ctx.user.id) {
        await removePushToken(input.token);
      }
      return { success: true } as const;
    }),

  status: protectedProcedure.query(async ({ ctx }) => {
    const tokens = await getPushTokensForUser(ctx.user.id);
    return { count: tokens.length };
  }),
});
