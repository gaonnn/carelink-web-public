import { systemRouter } from "./_core/systemRouter";
import { router } from "./_core/trpc";
import { accountsRouter } from "./routers/accounts";
import { alertsRouter } from "./routers/alerts";
import { authRouter } from "./routers/auth";
import { devicesRouter } from "./routers/devices";
import { patientsRouter } from "./routers/patients";
import { pushRouter } from "./routers/push";
import { vitalsRouter } from "./routers/vitals";

export const appRouter = router({
  system: systemRouter,
  auth: authRouter,
  accounts: accountsRouter,
  patients: patientsRouter,
  vitals: vitalsRouter,
  alerts: alertsRouter,
  push: pushRouter,
  devices: devicesRouter,
});

export type AppRouter = typeof appRouter;
