"""Run under a dedicated OS user for one Mi Fitness account."""

import argparse
import json
import os
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlsplit

from ble_preview_uploader import NoRedirect

SOURCE = "mi_fitness_cloud"


def events(points, earliest, latest):
    for point in points:
        if type(point.epoch_s) is not int or not earliest <= point.epoch_s <= latest:
            continue
        if type(point.spo2_pct) is not int or not 1 <= point.spo2_pct <= 100:
            continue
        yield datetime.fromtimestamp(point.epoch_s, timezone.utc), point.spo2_pct


def read_window(client, start, end):
    from types import SimpleNamespace

    continuous = client.spo2(start, end)
    single = client.raw_window("single_spo2", start, end)
    points = list(continuous.records)
    partial = bool(continuous.notes or single.notes)
    for row in single.raw:
        value = row.get("value") if isinstance(row, dict) else None
        if (
            not isinstance(value, dict)
            or type(value.get("time")) is not int
            or value["time"] != row.get("time")
        ):
            partial = True
            continue
        points.append(SimpleNamespace(epoch_s=value["time"], spo2_pct=value.get("spo2")))
    return sorted(set(events(points, start, end))), partial


def notify_cloud_alerts(participant, device, gateway):
    endpoint = os.environ.get("CARELINK_ALERT_FUNCTION_URL")
    secret = os.environ.get("CARELINK_SYNC_SECRET")
    if not endpoint or not secret:
        return
    url = urlsplit(endpoint)
    if url.scheme != "https" or not url.hostname or url.username is not None or url.fragment:
        raise ValueError("Expected HTTPS alert function")
    payload = json.dumps(
        {
            "participantId": participant,
            "deviceId": device,
            "gatewayId": gateway,
            "metric": "spo2",
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "x-carelink-sync-secret": secret,
        },
        method="POST",
    )
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=15):
            pass
    except (OSError, RuntimeError, ValueError) as error:
        print("Alert hook failed:", type(error).__name__, flush=True)


def collect():
    import psycopg
    from mifit import MiFit

    client = MiFit()
    if client.session.user_id != os.environ["MI_ACCOUNT_ID"] or client.session.region != "sg":
        raise ValueError("Account or Korea region mismatch")
    participant = os.environ["CARELINK_PARTICIPANT_ID"]
    device = os.environ["CARELINK_DEVICE_ID"]
    gateway = os.environ["CARELINK_GATEWAY_ID"]
    now = int(time.time())
    # The cloud feed is account-wide. Enrol only an account dedicated to this wearer.
    with psycopg.connect(os.environ["CARELINK_DATABASE_URL"]) as db:

        def binding(lock=False):
            sql = """select b.bound_at from public.carelink_device_bindings b
                     join public.carelink_devices d using(device_id)
                     where b.participant_id=%s and b.device_id=%s and d.gateway_id=%s"""
            return db.execute(
                sql + (" for share of b,d" if lock else ""), (participant, device, gateway)
            ).fetchone()

        linked = binding()
        if not linked:
            raise ValueError("No matching device binding")
        db.commit()
        start = max(now - 7 * 86400, int(linked[0].timestamp()))
        if start > now:
            return
        samples, partial = read_window(client, start, now)
        current = binding(lock=True)
        if current != linked:
            raise ValueError("Device binding changed")
        with db.cursor() as cur:
            cur.executemany(
                """insert into public.band_measurements
                (gateway_id,device_id,user_id,metric,value,measured_at,received_at,source,validation)
                values (%s,%s,%s,'spo2',%s,%s,now(),%s,'candidate')
                on conflict (device_id,metric,measured_at,value) do nothing""",
                [
                    (gateway, device, participant, value, stamp, SOURCE)
                    for stamp, value in samples
                    if stamp >= current[0]
                ],
            )
        if partial:
            print("Provider reported partial data; next sync will revisit the window.", flush=True)
    if samples:
        notify_cloud_alerts(participant, device, gateway)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--once", action="store_true", help="Sync to the configured database once")
    mode.add_argument(
        "--loop", action="store_true", help="Sync to the configured database every 15 minutes"
    )
    mode.add_argument(
        "--probe",
        action="store_true",
        help="Read the last seven days locally, without database writes",
    )
    args = parser.parse_args()
    if args.probe:
        from mifit import MiFit

        client = MiFit()
        if client.session.region != "sg":
            raise SystemExit("Check the region selected for the Korea account.")
        now = int(time.time())
        start = now - 7 * 86400
        rows, partial = read_window(client, start, now)
        if partial:
            print("Provider returned partial data.")
        print("Individual SpO2 records:", len(rows))
        return
    while True:
        try:
            collect()
            print("Sync completed.", flush=True)
        except Exception as err:  # noqa: BLE001 - redact third-party errors before retrying
            # Provider and PostgreSQL messages can contain personal data or credentials.
            print("Sync failed:", type(err).__name__, flush=True)
            if args.once:
                raise SystemExit(1) from None
        if args.once:
            break
        time.sleep(900)


if __name__ == "__main__":
    main()
