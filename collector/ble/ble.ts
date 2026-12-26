import type { Availability, BandSession, BandStartOptions } from "./types";

export async function getBleAvailability(): Promise<Availability> {
  return { available: false, reason: "이 플랫폼에서는 BLE를 사용할 수 없습니다." };
}

export async function startBleSession(_options: BandStartOptions): Promise<BandSession> {
  throw new Error("BLE is not available on this platform");
}
