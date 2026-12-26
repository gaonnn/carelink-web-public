"""Supplemental standard GATT collector. Writes a new local CSV, never uploads."""

import argparse
import asyncio
import csv
import os
import re
from datetime import datetime, timezone
from pathlib import Path

HR = "00002a37-0000-1000-8000-00805f9b34fb"
PLX_SPOT = "00002a5e-0000-1000-8000-00805f9b34fb"
PLX_CONTINUOUS = "00002a5f-0000-1000-8000-00805f9b34fb"


def decode(uuid, data):
    """Read only the primary measurement. Ignore unsupported or incomplete packets."""
    if uuid == HR:
        if len(data) < 2 or (data[0] & 4 and not data[0] & 2):
            return None
        end = 3 if data[0] & 1 else 2
        if len(data) < end:
            return None
        bpm = int.from_bytes(data[1:end], "little")
        if 1 <= bpm <= 250:
            return "heart_rate", bpm
    if uuid in (PLX_SPOT, PLX_CONTINUOUS) and len(data) >= 5:
        # The mandatory SpO2 and pulse rate fields are each a 16-bit SFLOAT.
        raw = int.from_bytes(data[1:3], "little")
        if 0x07FE <= raw <= 0x0802:
            return None
        mantissa = raw & 0xFFF
        exponent = raw >> 12
        if mantissa >= 0x800:
            mantissa -= 0x1000
        if exponent >= 8:
            exponent -= 16
        percent = mantissa * 10**exponent
        if 1 <= percent <= 100:
            return "spo2", round(percent, 3)
    return None


class Recorder:
    def __init__(self, stream, device_id):
        self.stream = stream
        self.writer = csv.writer(stream)
        self.device_id = device_id
        self.count = 0
        self.writer.writerow(
            ["measured_at", "metric", "value", "confidence", "source", "device_id"]
        )

    def record(self, characteristic, data):
        reading = decode(characteristic.uuid.lower(), data)
        if reading is None:
            return
        stamp = datetime.now(timezone.utc).isoformat()
        self.writer.writerow([stamp, *reading, "candidate", "ble-gatt", self.device_id])
        self.stream.flush()
        self.count += 1


async def listen(client, recorder, seconds):
    stopped = asyncio.Event()
    failure = None

    def receive(characteristic, data):
        nonlocal failure
        if stopped.is_set():
            return
        try:
            recorder.record(characteristic, data)
        except (OSError, csv.Error) as err:
            failure = err
            stopped.set()

    subscriptions = []
    try:
        for uuid in (HR, PLX_SPOT, PLX_CONTINUOUS):
            char = client.services.get_characteristic(uuid)
            if char and {"notify", "indicate"}.intersection(char.properties):
                await client.start_notify(char, receive)
                subscriptions.append(char)
        if not subscriptions:
            raise SystemExit("No standard HR or PLX notifications available.")
        try:
            await asyncio.wait_for(stopped.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass
        if failure:
            raise failure
        if not client.is_connected:
            raise SystemExit("Disconnected early. Check the partial CSV locally.")
    finally:
        stopped.set()
        for char in subscriptions:
            if client.is_connected:
                await client.stop_notify(char)


async def capture(path, address, device_id, seconds):
    from bleak import BleakClient, BleakScanner

    target = await BleakScanner.find_device_by_address(address, timeout=15)
    if target is None:
        raise SystemExit("Selected device not found.")
    async with BleakClient(target) as client:
        with await asyncio.to_thread(
            open,
            path,
            "x",
            newline="",
            encoding="utf-8",
            opener=lambda name, flags: os.open(name, flags, 0o600),
        ) as stream:
            recorder = Recorder(stream, device_id)
            await listen(client, recorder, seconds)
    if not recorder.count:
        raise SystemExit("No valid readings received.")
    print(f"Local records: {recorder.count}. Nothing uploaded.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, required=True, help="New file outside the repository")
    parser.add_argument("--seconds", type=int, default=60)
    args = parser.parse_args()
    address = os.getenv("CARELINK_BLE_ADDRESS", "").strip()
    device = os.getenv("CARELINK_DEVICE_ID", "").strip()
    if (
        not address
        or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", device)
        or device.casefold() == address.casefold()
    ):
        parser.error("Set CARELINK_BLE_ADDRESS and a separate pseudonymous CARELINK_DEVICE_ID")
    if not 1 <= args.seconds <= 3600:
        parser.error("Choose a duration between 1 and 3600 seconds")
    path = args.csv.expanduser().resolve()
    if (
        path.suffix.lower() != ".csv"
        or path.exists()
        or Path(__file__).resolve().parents[1] in path.parents
    ):
        parser.error("Choose a new .csv file outside the repository")
    try:
        asyncio.run(capture(path, address, device, args.seconds))
    except ImportError:
        raise SystemExit("Install requirements-ble.txt before capture.") from None
    except KeyboardInterrupt:
        raise SystemExit("Stopped. No upload.") from None
    except Exception as err:  # noqa: BLE001 - keep OS-specific BLE identifiers out of logs
        raise SystemExit(f"Collection stopped ({type(err).__name__}). No upload.") from None


if __name__ == "__main__":
    main()
