import { beforeAll, afterAll, describe, expect, it } from "vitest";
import express from "express";
import { type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { registerBridgeRoutes } from "../src/bridge";
import { appRouter } from "../src/routers";
import type { TrpcContext } from "../src/_core/context";

describe("Isolated bridge", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerBridgeRoutes(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });

  afterAll(() => { server.close() });

  it("requires a sync key to inspect the binding", async () => {
    const response = await fetch(base + "/api/bridge/ping");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ok: false, error: "missing_sync_key"});
  });

  it("rejects a submission without a sync key before any DB write", async () => {
    const response = await fetch(base + "/api/bridge/vitals", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ok: false, error: "missing_sync_key"});
  });

  it("returns an anonymous session until authenticated", async () => {
    const caller = appRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as TrpcContext);
    expect(await caller.auth.me()).toBeNull();
    expect(await caller.auth.logout()).toEqual({success: true});
  });
});
