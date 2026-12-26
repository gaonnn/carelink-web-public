export type BandMode = "demo" | "ble" | "health";

export type BandReading = {
  heartRate?: number | null;
  spo2?: number | null;
  measuredAt: Date;
  source: "demo" | "ble" | "health";
};

export type BandStatus = {
  state: "idle" | "connecting" | "connected" | "error" | "unavailable";
  message: string;
  deviceName?: string;
  deviceId?: string;
};

export type BandSession = {
  stop: () => void;
  deviceId?: string;
  deviceName?: string;
};

export type BandStartOptions = {
  onReading: (reading: BandReading) => void;
  onStatus: (status: BandStatus) => void;
  deviceId?: string | null;
};

export type Availability = { available: boolean; reason?: string };

