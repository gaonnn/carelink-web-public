"""CareLink CSV gateway. Defaults to a dry run. Python 3.10+, standard library."""

import argparse
import csv
import getpass
import json
import math
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = os.getenv("CARELINK_SUPABASE_URL", "").strip().rstrip("/")
KEY = os.getenv("CARELINK_PUBLISHABLE_KEY", "").strip()
DEVICE = os.getenv("CARELINK_DEVICE_ID", "").strip()
GATEWAY = os.getenv("CARELINK_GATEWAY_ID", "").strip()
PARTICIPANT = os.getenv("CARELINK_PARTICIPANT_ID", "").strip()


def validate_config():
    target = urllib.parse.urlsplit(URL)
    local = target.hostname in ("localhost", "127.0.0.1", "::1")
    if (
        not target.hostname
        or target.username is not None
        or target.password is not None
        or target.path
        or target.query
        or target.fragment
        or not (target.scheme == "https" or (local and target.scheme == "http"))
    ):
        raise ValueError("Check CARELINK_SUPABASE_URL")
    if not KEY.startswith("sb_publishable_") or not all((DEVICE, GATEWAY, PARTICIPANT)):
        raise ValueError("Set the public key and the three binding IDs")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Unexpected redirect from gateway")


def api(path, token=None, body=None, prefer=None):
    headers = {"apikey": KEY, "Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        headers["Content-Type"] = "application/json"
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(
        URL + path,
        headers=headers,
        data=None if body is None else json.dumps(body, allow_nan=False).encode("utf-8"),
    )
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=25) as res:
            raw = res.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {path.split('?')[0]}") from None


def table(name, **params):
    return "/rest/v1/" + name + "?" + urllib.parse.urlencode(params)


def parse_time(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("timezone required")
    return dt.astimezone(timezone.utc)


def rows_from_csv(path, bound, now):
    before = path.stat()
    found = {}
    skipped = 0
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not {"measured_at", "metric", "value", "confidence"}.issubset(reader.fieldnames or []):
            raise ValueError("unexpected CSV headers")
        for row in reader:
            standard = (
                reader.fieldnames is not None
                and "source" in reader.fieldnames
                and row.get("source") == "ble-gatt"
            )
            if (standard or "device_id" in (reader.fieldnames or [])) and (
                not DEVICE or row.get("device_id") != DEVICE
            ):
                raise RuntimeError("CSV_DEVICE_MISMATCH")
            if "source" in (reader.fieldnames or []) and row.get("source") not in (
                "ble-gatt",
                "xiaomi-fe95-stored",
            ):
                raise RuntimeError("UNSUPPORTED_SOURCE")
            try:
                stamp, metric, value = (
                    parse_time(row["measured_at"]),
                    row["metric"],
                    float(row["value"]),
                )
                if not math.isfinite(value) or stamp < bound or stamp > now + timedelta(minutes=2):
                    raise ValueError()
                if not (
                    (metric == "heart_rate" and 1 <= value <= 250)
                    or (metric == "spo2" and 1 <= value <= 100)
                ):
                    raise ValueError()
                if row["confidence"] not in ("candidate", "screen_compared"):
                    raise ValueError()
                found[(metric, stamp, value)] = {
                    "gateway_id": GATEWAY,
                    "device_id": DEVICE,
                    "user_id": PARTICIPANT,
                    "metric": metric,
                    "value": value,
                    "measured_at": stamp.isoformat(),
                    "source": "ble-gatt" if standard else "xiaomi-fe95-stored",
                    "validation": "candidate",
                }
            except (ValueError, TypeError, KeyError, AttributeError):
                skipped += 1
    after = path.stat()
    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
        raise RuntimeError("CSV_CHANGED_DURING_READ: retry on next sync")
    return list(found.values()), skipped, datetime.fromtimestamp(after.st_mtime, timezone.utc)


def sync(path, session, write):
    token = session["access_token"]
    grant = api(
        table("carelink_gateway_access", select="device_id", device_id="eq." + DEVICE), token
    )
    if len(grant) != 1 or grant[0]["device_id"] != DEVICE:
        raise RuntimeError("GATEWAY_ACCESS_DENIED")
    binding = api(
        table(
            "carelink_device_bindings",
            select="device_id,participant_id,bound_at",
            device_id="eq." + DEVICE,
        ),
        token,
    )
    devices = api(
        table("carelink_devices", select="device_id,gateway_id", device_id="eq." + DEVICE), token
    )
    if (
        len(binding) != 1
        or binding[0]["participant_id"] != PARTICIPANT
        or binding[0]["device_id"] != DEVICE
        or len(devices) != 1
        or devices[0]["device_id"] != DEVICE
        or devices[0]["gateway_id"] != GATEWAY
    ):
        raise RuntimeError("BINDING_MISMATCH")
    rows, skipped, modified = rows_from_csv(
        path, parse_time(binding[0]["bound_at"]), datetime.now(timezone.utc)
    )
    print(f"BINDING_OK | ELIGIBLE={len(rows)} | SKIPPED={skipped}", flush=True)
    if not write:
        print("DRY_RUN_OK: no data uploaded", flush=True)
        return
    inserted = 0
    for i in range(0, len(rows), 100):
        result = api(
            table(
                "band_measurements", on_conflict="device_id,metric,measured_at,value", select="id"
            ),
            token,
            rows[i : i + 100],
            "resolution=ignore-duplicates,return=representation",
        )
        inserted += len(result or [])
    api(
        table("carelink_gateway_status", on_conflict="device_id"),
        token,
        [
            {
                "device_id": DEVICE,
                "csv_modified_at": modified.isoformat(),
                "eligible_count": len(rows),
                "inserted_count": inserted,
            }
        ],
        "resolution=merge-duplicates,return=minimal",
    )
    print(f"UPLOAD_OK | INSERTED={inserted} | HEARTBEAT_OK", flush=True)


def self_test():
    # Synthetic fixture in a temporary local directory. No API calls, no database writes.
    bound = parse_time("2026-12-01T06:28:00+00:00")
    now = parse_time("2026-12-01T07:00:00+00:00")
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "fixture.csv"
        p.write_text(
            "measured_at,metric,value,confidence\n"
            "2026-12-01T15:29:00+09:00,heart_rate,84,candidate\n"
            "2026-12-01T06:29:00Z,heart_rate,84,candidate\n"
            "2026-12-01T15:30:00+09:00,spo2,97,screen_compared\n"
            "2026-12-01T06:00:00Z,heart_rate,80,candidate\n"
            "2026-12-01T06:31:00Z,spo2,101,candidate\n"
            "2026-12-01T07:10:00Z,heart_rate,84,candidate\n"
            "2026-12-01T06:31:00Z,heart_rate,nan,candidate\n",
            encoding="utf-8",
        )
        rows, skipped, _ = rows_from_csv(p, bound, now)
        assert len(rows) == 2 and skipped == 4
        assert all(r["validation"] == "candidate" and r["device_id"] == DEVICE for r in rows)
        print(
            "SELF_TEST_OK: timezone, duplicate, invalid, future, binding, validation checks; no network",
            flush=True,
        )


def collect(path, source):
    # Only run an explicitly supplied local collector, never code discovered next to a CSV.
    source = source.resolve()
    root = source.parent
    if not source.is_file():
        raise RuntimeError("COLLECTOR_MISSING")
    before = path.stat().st_mtime_ns if path.exists() else None
    proc = subprocess.Popen(
        [sys.executable, "-u", str(source)],
        cwd=root,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    try:
        output, _ = proc.communicate(timeout=240)
    except (subprocess.TimeoutExpired, KeyboardInterrupt):
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            proc.kill()
        proc.communicate()
        raise
    if proc.returncode or "AUTO_UPDATE_SUCCESS" not in output.splitlines():
        raise RuntimeError("COLLECTION_FAILED_NO_UPLOAD")
    if not path.exists() or path.stat().st_mtime_ns == before:
        raise RuntimeError("CSV_NOT_REFRESHED_NO_UPLOAD")
    print("COLLECTION_OK", flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--csv", type=Path, help="File for this binding only")
    p.add_argument("--write", action="store_true")
    p.add_argument("--loop", action="store_true")
    p.add_argument("--self-test", action="store_true")
    p.add_argument(
        "--credential-stdin",
        action="store_true",
        help="Read local credential JSON from stdin, never from command line",
    )
    p.add_argument(
        "--collect-script", type=Path, help="Optional trusted local carelink_auto_update.py"
    )
    p.add_argument(
        "--start", action="store_true", help="Dry run, then locally confirm continuous uploads"
    )
    args = p.parse_args()
    if args.self_test:
        self_test()
        return
    if args.start:
        args.loop = True
        args.write = True
    if args.loop and not args.write:
        p.error("--loop requires --write")
    if args.start and args.credential_stdin:
        p.error("--start cannot be combined with credential stdin")
    if not args.csv:
        p.error("Specify --csv for this device")
    if args.collect_script:
        if (
            args.collect_script.name != "carelink_auto_update.py"
            or not args.collect_script.is_file()
            or args.collect_script.resolve().parent != args.csv.resolve().parent
        ):
            p.error("Expected the trusted carelink_auto_update.py beside the output CSV")
    elif not args.csv.is_file():
        p.error("CSV file not found")
    try:
        validate_config()
    except ValueError as error:
        p.error(str(error))
    print("CareLink gateway | " + ("upload enabled" if args.write else "dry run"))
    if args.credential_stdin:
        creds = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
        email, password = creds["email"], creds["password"]
        del creds
    else:
        email = input("Gateway account email: ").strip()
        password = getpass.getpass("Gateway account password: ")

    def authenticate():
        return api(
            "/auth/v1/token?grant_type=password", body={"email": email, "password": password}
        )

    session = None
    if args.start:
        session = authenticate()
        if args.collect_script:
            collect(args.csv, args.collect_script)
        sync(args.csv, session, False)
        if (
            input("Upload the verified records to your configured project? Type YES: ").strip()
            != "YES"
        ):
            print("CANCELLED")
            return
    while True:
        delay = 60
        try:
            if session is None:
                session = authenticate()
            elif time.time() > session.get("expires_at", 0) - 60:
                try:
                    session = api(
                        "/auth/v1/token?grant_type=refresh_token",
                        body={"refresh_token": session["refresh_token"]},
                    )
                except RuntimeError:
                    session = None
                    raise
            if args.collect_script:
                collect(args.csv, args.collect_script)
            sync(args.csv, session, args.write)
        except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as e:
            msg = str(e) if isinstance(e, RuntimeError) else type(e).__name__
            print("SYNC_FAILED:", msg, flush=True)
            if not args.loop:
                raise SystemExit(1) from None
            if msg in (
                "BINDING_MISMATCH",
                "GATEWAY_ACCESS_DENIED",
                "CSV_DEVICE_MISMATCH",
                "UNSUPPORTED_SOURCE",
            ):
                raise SystemExit(2)
            if msg.startswith(("HTTP 400: /auth/", "HTTP 401:", "HTTP 429:")):
                session = None
                delay = 300
        if not args.loop:
            break
        time.sleep(delay)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nSTOPPED")
    except (RuntimeError, OSError, ValueError) as e:
        print(
            "START_FAILED:", str(e) if isinstance(e, RuntimeError) else type(e).__name__, flush=True
        )
        raise SystemExit(1) from None
