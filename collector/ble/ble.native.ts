import { PermissionsAndroid, Platform } from "react-native";
import type { Availability, BandSession, BandStartOptions } from "./types";

const HR_SERVICE = "0000180d-0000-1000-8000-00805f9b34fb";
const HR_CHARACTERISTIC = "00002a37-0000-1000-8000-00805f9b34fb";
const PLX_SERVICE = "00001822-0000-1000-8000-00805f9b34fb";
const PLX_CHARACTERISTIC = "00002a5e-0000-1000-8000-00805f9b34fb";

function loadBle(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("react-native-ble-plx");
  } catch {
    return null;
  }
}

export async function getBleAvailability(): Promise<Availability> {
  const mod = loadBle();
  if (!mod?.BleManager) {
    return {
      available: false,
      reason:
        "BLE 네이티브 모듈이 없어요. Expo Go에서는 사용할 수 없고, 개발 빌드(EAS Dev Client)가 필요합니다.",
    };
  }
  return { available: true };
}

function decodeBase64(value: string | null | undefined): Uint8Array {
  if (!value) return new Uint8Array();
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = value.replace(/[^A-Za-z0-9+/]/g, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) continue;
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function parseHeartRate(bytes: Uint8Array): number | null {
  if (bytes.length < 2) return null;
  const flags = bytes[0];
  if ((flags & 0x01) !== 0) {
    return bytes.length < 3 ? null : bytes[1] | (bytes[2] << 8);
  }
  return bytes[1];
}

function parseSfloat(raw: number): number {
  let mantissa = raw & 0x0fff;
  let exponent = (raw >> 12) & 0x0f;
  if (mantissa >= 0x800) mantissa -= 0x1000;
  if (exponent >= 0x8) exponent -= 0x10;
  return mantissa * Math.pow(10, exponent);
}

function parseSpo2(bytes: Uint8Array): number | null {
  if (bytes.length < 3) return null;
  const value = parseSfloat(bytes[1] | (bytes[2] << 8));
  return Number.isFinite(value) && value >= 50 && value <= 100 ? Math.round(value) : null;
}

async function requestAndroidPermissions(): Promise<void> {
  if (Platform.OS !== "android") return;
  const version = Number(Platform.Version);
  if (version >= 31) {
    await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
  } else {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  }
}

export async function startBleSession(options: BandStartOptions): Promise<BandSession> {
  const mod = loadBle();
  if (!mod?.BleManager) {
    throw new Error("BLE 네이티브 모듈을 불러올 수 없습니다.");
  }
  if (!options.deviceId) throw new Error("연결할 밴드의 기기 ID를 지정해 주세요.");
  await requestAndroidPermissions();
  options.onStatus({
    state: "connecting",
    message: "주변의 밴드를 찾고 있어요. 밴드를 착용하고 가까이에 두세요.",
  });

  let restoredPeripheralIds: string[] = [];
  const manager = new mod.BleManager({
    restoreStateIdentifier: "carelink-band-central",
    restoreStateFunction: (restoredState: any) => {
      const peripherals = restoredState?.connectedPeripherals;
      restoredPeripheralIds = Array.isArray(peripherals)
        ? peripherals.map((peripheral: any) => typeof peripheral === "string" ? peripheral : peripheral?.id).filter(Boolean)
        : [];
    },
  });
  let connected: any = null;
  if (restoredPeripheralIds.length) {
    try {
      const restored = await manager.connectedDevices([HR_SERVICE]);
      connected = restored.find((item: any) =>
        restoredPeripheralIds.includes(item.id) && (!options.deviceId || options.deviceId === item.id),
      ) ?? null;
    } catch {
      connected = null;
    }
  }
  if (!connected) {
    const device = await new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => {
        manager.stopDeviceScan();
        reject(
          new Error(
            options.deviceId
              ? "CareLink에 등록된 밴드를 찾지 못했어요. 기기 화면에서 다시 페어링해 주세요."
              : "밴드를 찾지 못했어요. 미피트니스에서 밴드를 연결하고, 밴드의 심박 브로드캐스트 설정을 확인해 주세요.",
          ),
        );
      }, 15_000);
  
      manager.startDeviceScan(null, null, (error: any, scanned: any) => {
        if (error) {
          clearTimeout(timeout);
          manager.stopDeviceScan();
          reject(error);
          return;
        }
        if (!scanned) return;
        if (options.deviceId && scanned.id !== options.deviceId) return;
        clearTimeout(timeout);
        manager.stopDeviceScan();
        resolve(scanned);
      });
    });
    connected = await device.connect();
  }
  await connected.discoverAllServicesAndCharacteristics();
  const discoveredServices = await connected.services();
  const hasHeartRateService = discoveredServices.some((service: any) => service.uuid.toLowerCase() === HR_SERVICE);
  const heartRateCharacteristics = hasHeartRateService
    ? await connected.characteristicsForService(HR_SERVICE)
    : [];
  const hasHeartRateMeasurement = heartRateCharacteristics.some(
    (characteristic: any) => characteristic.uuid.toLowerCase() === HR_CHARACTERISTIC,
  );
  if (!hasHeartRateService || !hasHeartRateMeasurement) {
    await manager.cancelDeviceConnection(connected.id).catch(() => undefined);
    manager.destroy();
    throw new Error("밴드가 외부 앱에 표준 BLE 심박 서비스를 제공하지 않습니다.");
  }

  const subscriptions: Array<{ remove: () => void }> = [];
  let hasSpo2Characteristic = false;

  try {
    const hasPlxService = discoveredServices.some((service: any) => service.uuid.toLowerCase() === PLX_SERVICE);
    if (hasPlxService) {
      const characteristics = await connected.characteristicsForService(PLX_SERVICE);
      const hasPlxMeasurement = characteristics.some((characteristic: any) => characteristic.uuid.toLowerCase() === PLX_CHARACTERISTIC);
      if (hasPlxMeasurement) {
        hasSpo2Characteristic = true;
        const plx = connected.monitorCharacteristicForService(
          PLX_SERVICE,
          PLX_CHARACTERISTIC,
          (error: any, characteristic: any) => {
            if (error) return;
            const spo2 = parseSpo2(decodeBase64(characteristic?.value));
            if (spo2 == null) return;
            options.onReading({
              heartRate: null,
              spo2,
              measuredAt: new Date(),
              source: "ble",
            });
          },
        );
        subscriptions.push(plx);
      }
    }
  } catch {
    hasSpo2Characteristic = false;
  }

  const heartSubscription = connected.monitorCharacteristicForService(
    HR_SERVICE,
    HR_CHARACTERISTIC,
    (error: any, characteristic: any) => {
      if (error) return;
      const heartRate = parseHeartRate(decodeBase64(characteristic?.value));
      if (heartRate == null || heartRate < 1 || heartRate > 250) return;
      options.onReading({
        heartRate,
        spo2: null,
        measuredAt: new Date(),
        source: "ble",
      });
    },
  );
  subscriptions.push(heartSubscription);

  const deviceName = connected.localName || connected.name || "Xiaomi Smart Band";
  options.onStatus({
    state: "connected",
    message: hasSpo2Characteristic ? "BLE 심박수와 SpO₂ 특성을 찾았어요." : "BLE 심박수 연결됨 · 밴드가 표준 SpO₂ 서비스를 제공하지 않아 산소포화도는 아직 수신되지 않습니다.",
    deviceName,
    deviceId: connected.id,
  });

  return {
    deviceId: connected.id,
    deviceName,
    stop: () => {
      subscriptions.forEach((subscription) => {
        try {
          subscription.remove();
        } catch {
          // ignore
        }
      });
      try {
        manager.cancelDeviceConnection(connected.id);
      } catch {
        // ignore
      }
      manager.destroy();
      options.onStatus({ state: "idle", message: "BLE 연결을 해제했어요." });
    },
  };
}

