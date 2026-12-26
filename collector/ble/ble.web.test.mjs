import assert from "node:assert/strict";
import test from "node:test";
import { getBleAvailability, startBleSession } from "./ble.web.ts";

test("Web Bluetooth streams independent HR and PLX notifications and stops cleanly", async () => {
  const events = new Map();
  const statuses = [];
  const readings = [];
  const service = {
    async getCharacteristic(id) {
      return {
        async startNotifications() {},
        addEventListener(_, listener) {
          events.set(id, (bytes) => listener({ target: { value: new DataView(Uint8Array.from(bytes).buffer) } }));
        },
      };
    },
  };
  const device = {
    gatt: {
      async connect() { return { getPrimaryService: async () => service }; },
      disconnect() { events.get("gattserverdisconnected")(); },
    },
    addEventListener(type, handler) { events.set(type, handler); },
  };
  Object.defineProperty(navigator, "bluetooth", {
    value: { requestDevice: async () => device }, configurable: true,
  });
  try {
    assert.equal((await getBleAvailability()).available, true);
    const session = await startBleSession({
      onReading: (r) => readings.push([r.heartRate, r.spo2]),
      onStatus: (s) => statuses.push(s.state),
    });
    const pulse = events.get("heart_rate_measurement");
    const oxygen = events.get("00002a5e-0000-1000-8000-00805f9b34fb");
    pulse([1, 55]);
    pulse([0, 74]);
    oxygen([0, 98, 0, 74, 0]);
    oxygen([0, 255, 7, 74, 0]);
    pulse([1, 75, 0]);
    session.stop();
    pulse([0, 76]);
    assert.deepEqual(readings, [[74, null], [null, 98], [75, null]]);
    assert.deepEqual(statuses, ["connecting", "connected", "idle"]);
  } finally {
    delete navigator.bluetooth;
  }
});
