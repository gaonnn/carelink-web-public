"""Synthetic signals and a simulated gateway. No device, network, or login required."""

import asyncio
import csv
import io
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import ble_preview_uploader as gateway
from collect_ble import HR, PLX_CONTINUOUS, PLX_SPOT, Recorder, decode, listen


class Packets(unittest.TestCase):
    def test_heart_rate_width_and_contact(self):
        self.assertEqual(decode(HR, bytes([0, 78])), ("heart_rate", 78))
        self.assertEqual(decode(HR, bytes([1, 120, 0])), ("heart_rate", 120))
        for packet in ([], [1, 80], [0, 0], [1, 1, 1], [4, 80]):
            self.assertIsNone(decode(HR, bytes(packet)))

    def test_oxygen_sfloat(self):
        self.assertEqual(decode(PLX_SPOT, bytes([0, 98, 0, 80, 0])), ("spo2", 98))
        self.assertEqual(decode(PLX_CONTINUOUS, bytes([0, 0xCF, 0xF3, 80, 0])), ("spo2", 97.5))
        for packet in ([0, 98], [0, 101, 0, 80, 0], [0, 255, 7, 80, 0], [0, 0, 8, 80, 0]):
            self.assertIsNone(decode(PLX_SPOT, bytes(packet)))


class Simulation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "sample.csv"
        self.bound = datetime.now(timezone.utc) - timedelta(hours=1)
        settings = patch.multiple(
            gateway, DEVICE="band-test", GATEWAY="hub-test", PARTICIPANT="demo-test"
        )
        settings.start()
        self.addCleanup(settings.stop)
        self.writes = []
        self.grant = [{"device_id": gateway.DEVICE}]
        self.binding = [
            {
                "device_id": gateway.DEVICE,
                "participant_id": gateway.PARTICIPANT,
                "bound_at": self.bound.isoformat(),
            }
        ]
        self.devices = [{"device_id": gateway.DEVICE, "gateway_id": gateway.GATEWAY}]
        api = patch.object(gateway, "api", self.request)
        api.start()
        self.addCleanup(api.stop)
        output = redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def request(self, path, token, body=None, prefer=None):
        self.assertEqual(token, "local-test")
        name = path.split("?")[0].split("/")[-1]
        if body is not None:
            self.writes.append((name, body, prefer))
            return body
        return {
            "carelink_gateway_access": self.grant,
            "carelink_device_bindings": self.binding,
            "carelink_devices": self.devices,
        }[name]

    def sync(self, write=False):
        gateway.sync(self.path, {"access_token": "local-test"}, write)

    def test_notifications_to_csv_then_preview_and_upload(self):
        samples = {HR: bytes([0, 72]), PLX_SPOT: bytes([0, 96, 0, 72, 0])}
        closed = []

        def lookup(uuid):
            if uuid in samples:
                return SimpleNamespace(
                    uuid=uuid, properties=["indicate" if uuid == PLX_SPOT else "notify"]
                )

        async def subscribe(char, callback):
            callback(char, samples[char.uuid])

        async def unsubscribe(char):
            closed.append(char.uuid)

        fake = SimpleNamespace(
            services=SimpleNamespace(get_characteristic=lookup),
            is_connected=True,
            start_notify=subscribe,
            stop_notify=unsubscribe,
        )
        with self.path.open("w", newline="") as stream:
            recorder = Recorder(stream, gateway.DEVICE)
            asyncio.run(listen(fake, recorder, 0.01))
            self.assertEqual(recorder.count, 2)
        self.assertCountEqual(closed, samples.keys())
        self.sync()
        self.assertFalse(self.writes)
        self.sync(True)
        self.assertEqual(
            [name for name, _, _ in self.writes], ["band_measurements", "carelink_gateway_status"]
        )
        _, records, preference = self.writes[0]
        self.assertIn("ignore-duplicates", preference)
        self.assertEqual(
            [(r["metric"], r["value"]) for r in records], [("heart_rate", 72), ("spo2", 96)]
        )
        for row in records:
            self.assertEqual(row["source"], "ble-gatt")
            self.assertEqual(row["user_id"], gateway.PARTICIPANT)
            self.assertEqual(row["validation"], "candidate")
        self.assertEqual(self.writes[1][1][0]["inserted_count"], 2)

    def test_no_grant(self):
        self.grant.clear()
        with self.assertRaisesRegex(RuntimeError, "GATEWAY_ACCESS_DENIED"):
            self.sync(True)
        self.assertFalse(self.writes)

    def test_reassigned_device(self):
        self.binding[0]["participant_id"] = "new-assignment"
        with self.assertRaisesRegex(RuntimeError, "BINDING_MISMATCH"):
            self.sync(True)
        self.assertFalse(self.writes)

    def test_wrong_device_csv(self):
        with self.path.open("w", newline="") as stream:
            Recorder(stream, "different-band").record(SimpleNamespace(uuid=HR), bytes([0, 75]))
        with self.assertRaisesRegex(RuntimeError, "CSV_DEVICE_MISMATCH"):
            self.sync(True)
        self.assertFalse(self.writes)

    def test_legacy_csv_filters_time_and_duplicates_and_limits_batch_size(self):
        with self.path.open("w", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(["measured_at", "metric", "value", "confidence"])
            for index in [*range(101), 0, -1]:
                stamp = (self.bound + timedelta(seconds=index)).isoformat()
                writer.writerow([stamp, "heart_rate", 78, "candidate"])
            writer.writerow(["invalid", "spo2", 98, "candidate"])
        self.sync(True)
        self.assertEqual(
            [len(records) for name, records, _ in self.writes if name == "band_measurements"],
            [100, 1],
        )
        self.assertEqual(self.writes[0][1][0]["source"], "xiaomi-fe95-stored")

    def test_unsafe_endpoint(self):
        for target in [
            "http://example.invalid",
            "https://example.invalid/api",
            "https://name@example.invalid",
        ]:
            with (
                patch.object(gateway, "URL", target),
                patch.object(gateway, "KEY", "sb_publishable_" + "test"),
                self.assertRaisesRegex(ValueError, "CARELINK_SUPABASE_URL"),
            ):
                gateway.validate_config()


if __name__ == "__main__":
    unittest.main()
