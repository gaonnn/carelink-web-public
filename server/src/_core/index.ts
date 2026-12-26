import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { clearLegacySessionCookie } from "./cookies";
import { registerBridgeRoutes } from "../bridge";
import { ensureSeed } from "../seed";
import { startDeviceMonitor } from "../monitor";

async function startServer() {
  const app = express();
  const server = createServer(app);

  app.use(createCorsMiddleware());
  app.use(clearLegacySessionCookie());

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));

  registerBridgeRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  // Public checkout: no demo accounts or periodic jobs on startup by default.
  if (process.env.CARELINK_SEED_DEMO === "1") {
    if (process.env.NODE_ENV === "production" || !process.env.DATABASE_URL ||
        (process.env.SEED_PASSWORD ?? "").length < 16) {
      throw new Error("Demo setup requires an isolated development database and a seed password.");
    }
    await ensureSeed();
  }
  if (process.env.DATABASE_URL && process.env.CARELINK_ENABLE_MONITOR === "1") {
    startDeviceMonitor();
  }

  const port = parseInt(process.env.PORT || "3000");
  server.listen(port, "127.0.0.1", () => {
    console.log("[api] server listening");
  });
}

startServer().catch(() => {
  console.error("[api] server failed to start");
});
