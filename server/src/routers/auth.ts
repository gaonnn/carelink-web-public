import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  createSession,
  getBearerToken,
  hashPassword,
  revokeAllSessions,
  revokeSession,
  toPublicUser,
  verifyPassword,
} from "../auth";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getUserByEmail, updateAccount } from "../store";

const attempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return;
  }
  if (entry.count >= 6) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    });
  }
  entry.count += 1;
}

function clearRateLimit(key: string): void {
  attempts.delete(key);
}

export const authRouter = router({
  login: publicProcedure
    .input(
      z.object({
        email: z.string().trim().email().max(320),
        password: z.string().min(1).max(200),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const email = input.email.toLowerCase();
      const rateKey = `${ctx.req.ip ?? "unknown"}:${email}`;
      checkRateLimit(rateKey);

      const user = await getUserByEmail(email);
      if (!user || !verifyPassword(input.password, user.passwordHash)) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "이메일 또는 비밀번호를 확인해 주세요.",
        });
      }
      if (!user.isActive) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "비활성화된 계정입니다. 관리자에게 문의해 주세요.",
        });
      }

      clearRateLimit(rateKey);
      const signedInAt = new Date();
      await updateAccount(user.id, { lastSignedIn: signedInAt });
      const token = await createSession(user.id);
      return {
        token,
        user: toPublicUser({ ...user, lastSignedIn: signedInAt }),
      };
    }),

  me: publicProcedure.query(({ ctx }) => (ctx.user ? toPublicUser(ctx.user) : null)),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    await revokeSession(getBearerToken(ctx.req));
    return { success: true } as const;
  }),

  changePassword: protectedProcedure
    .input(
      z.object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8).max(200),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (!verifyPassword(input.currentPassword, ctx.user.passwordHash)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "현재 비밀번호가 일치하지 않습니다.",
        });
      }
      await updateAccount(ctx.user.id, { passwordHash: hashPassword(input.newPassword) });
      await revokeAllSessions(ctx.user.id);
      const token = await createSession(ctx.user.id);
      return { token };
    }),
});
