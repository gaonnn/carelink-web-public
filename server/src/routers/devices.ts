import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { createBridgeKey } from "../auth";
import { ensureProfile, getLatestVital, toPublicProfile, updateProfile } from "../store";

export const devicesRouter = router({
  info: protectedProcedure.query(async ({ ctx }) => {
    const profile = await ensureProfile(ctx.user.id);
    const latest = await getLatestVital(ctx.user.id);
    return {
      profile: toPublicProfile(profile),
      latest,
      bridge: {
        prefix: profile.bridgeKeyPrefix,
        createdAt: profile.bridgeKeyCreatedAt,
        hasKey: Boolean(profile.bridgeKeyPrefix),
        endpoint: "/api/bridge/vitals",
      },
    };
  }),

  rotateBridgeKey: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user.role !== "patient") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "환자 계정에서만 동기화 키를 발급할 수 있습니다.",
      });
    }
    const key = createBridgeKey();
    await updateProfile(ctx.user.id, {
      bridgeKeyHash: key.hash,
      bridgeKeyPrefix: key.prefix,
      bridgeKeyCreatedAt: new Date(),
    });
    return { key: key.key, prefix: key.prefix, createdAt: new Date() };
  }),
});
