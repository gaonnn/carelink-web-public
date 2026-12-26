import type { Availability, BandSession, BandStartOptions } from "./types";

const PLX_SERVICE = "00001822-0000-1000-8000-00805f9b34fb";
const PLX_SPOT = "00002a5e-0000-1000-8000-00805f9b34fb";

type WebBluetooth = {
  requestDevice: (options: {
    filters: Array<{ services: string[] }>;
    optionalServices: string[];
  }) => Promise<{
    name?: string;
    gatt?: {
      connect: () => Promise<{
        getPrimaryService: (service: string) => Promise<{
          getCharacteristic: (characteristic: string) => Promise<{
            startNotifications: () => Promise<unknown>;
            addEventListener: (type: string, listener: (event: any) => void) => void;
            stopNotifications?: () => Promise<unknown>;
          }>;
        }>;
        disconnect: () => void;
      }>;
      disconnect: () => void;
    };
    addEventListener?: (type: string, listener: () => void) => void;
  }>;
};

function bluetooth(): WebBluetooth | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as unknown as { bluetooth?: WebBluetooth }).bluetooth ?? null;
}

export async function getBleAvailability(): Promise<Availability> {
  if (!bluetooth()) {
    return {
      available: false,
      reason:
        "이 브라우저는 Web Bluetooth를 지원하지 않아요. Android Chrome 또는 데스크톱 Chrome에서 시도하거나 앱 개발 빌드를 사용해 주세요.",
    };
  }
  return { available: true };
}

function parseHeartRate(value: DataView): number | null {
  if (value.byteLength < 2) return null;
  const flags = value.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  if (is16Bit && value.byteLength < 3) return null;
  return is16Bit ? value.getUint16(1, true) : value.getUint8(1);
}

function parseSfloat(raw: number): number {
  let mantissa = raw & 0x0fff;
  let exponent = (raw >> 12) & 0x0f;
  if (mantissa >= 0x800) mantissa -= 0x1000;
  if (exponent >= 0x8) exponent -= 0x10;
  return mantissa * Math.pow(10, exponent);
}

function parseSpo2(value: DataView): number | null {
  if (value.byteLength < 3) return null;
  const spo2 = parseSfloat(value.getUint16(1, true));
  return Number.isFinite(spo2) && spo2 >= 1 && spo2 <= 100 ? Math.round(spo2) : null;
}

export async function startBleSession(options: BandStartOptions): Promise<BandSession> {
  const api = bluetooth();
  if (!api) throw new Error("Web Bluetooth is not available");
  options.onStatus({
    state: "connecting",
    message: "주변의 밴드를 찾고 있어요. 브라우저 선택창에서 기기를 골라 주세요.",
  });

  const device = await api.requestDevice({
    filters: [{ services: ["heart_rate"] }],
    optionalServices: ["heart_rate", PLX_SERVICE, "battery_service"],
  });
  if (!device.gatt) throw new Error("GATT not available");

  const server = await device.gatt.connect();
  let heartCharacteristic;
  try {
    const heartService = await server.getPrimaryService("heart_rate");
    heartCharacteristic = await heartService.getCharacteristic("heart_rate_measurement");
    await heartCharacteristic.startNotifications();
  } catch (error) {
    server.disconnect();
    throw error;
  }
  let stopped = false;

  try {
    const plxService = await server.getPrimaryService(PLX_SERVICE);
    const plxCharacteristic = await plxService.getCharacteristic(PLX_SPOT);
    await plxCharacteristic.startNotifications();
    plxCharacteristic.addEventListener("characteristicvaluechanged", (event: any) => {
      const spo2 = parseSpo2(event.target.value as DataView);
      if (stopped || spo2 == null) return;
      options.onReading({ heartRate: null, spo2, measuredAt: new Date(), source: "ble" });
    });
  } catch {
    // SpO2 is device-dependent; Mi Fitness/Health Connect remains the fallback.
  }

  heartCharacteristic.addEventListener("characteristicvaluechanged", (event: any) => {
    const heartRate = parseHeartRate(event.target.value as DataView);
    if (stopped || heartRate == null || heartRate < 1 || heartRate > 250) return;
    options.onReading({
      heartRate,
      spo2: null,
      measuredAt: new Date(),
      source: "ble",
    });
  });

  device.addEventListener?.("gattserverdisconnected", () => {
    if (stopped) return;
    stopped = true;
    options.onStatus({
      state: "error",
      message: "밴드 연결이 끊어졌어요. 다시 연결해 주세요.",
      deviceName: device.name,
    });
  });

  options.onStatus({
    state: "connected",
    message: "BLE 심박 스트림을 받고 있어요.",
    deviceName: device.name ?? "BLE 심박 기기",
  });

  return {
    stop: () => {
      stopped = true;
      try {
        device.gatt?.disconnect();
      } catch {
        // ignore
      }
      options.onStatus({ state: "idle", message: "BLE 연결을 해제했어요." });
    },
  };
}
