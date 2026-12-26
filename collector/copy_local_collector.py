"""Copy only known local BLE collection scripts and local Python dependencies into a fresh workspace.
Never copy old uploaders, credentials, data or generated CSV files."""

import ast
import pathlib
import re
import shutil
import sys

source = pathlib.Path(sys.argv[1]).resolve()
target = pathlib.Path(sys.argv[2]).resolve()
required = {
    "carelink_auto_update.py",
    "carelink_records_probe.py",
    "carelink_download_records.py",
    "carelink_decode_records_v2.py",
}
blocked = re.compile(
    r"(upload|supabase|live_gateway|live_supabase|all_in_one|make_single)", re.IGNORECASE
)
pending = sorted(required)
done = set()
while pending:
    name = pending.pop()
    if name in done:
        continue
    if blocked.search(name):
        raise SystemExit("UNSAFE_DEPENDENCY: " + name)
    src = source / name
    if not src.is_file():
        raise SystemExit("MISSING_SOURCE: " + name)
    if src.is_symlink() or src.resolve().parent != source:
        raise SystemExit("EXTERNAL_SOURCE: " + name)
    raw = src.read_bytes()
    tree = ast.parse(raw, filename=name)
    for node in ast.walk(tree):
        mods = (
            [a.name for a in node.names]
            if isinstance(node, ast.Import)
            else [node.module]
            if isinstance(node, ast.ImportFrom) and node.module
            else []
        )
        for mod in mods:
            candidate = mod.split(".")[0] + ".py"
            if (source / candidate).is_file():
                pending.append(candidate)
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            value = node.value
            if re.match(r"^[A-Za-z]:[\\/]", value) or value.startswith(("\\\\", "/home/", "/mnt/")):
                raise SystemExit("ABSOLUTE_PATH_REVIEW_REQUIRED: " + name)
            if re.search(r"https?://[^\s]+\.supabase\.(co|in)", value, re.IGNORECASE):
                raise SystemExit("OLD_DATABASE_REFERENCE: " + name)
            for candidate in re.findall(r"\bcarelink_[A-Za-z0-9_]+\.py\b", value):
                if (source / candidate).is_file():
                    pending.append(candidate)
    dest = target / name
    if dest.exists():
        raise SystemExit("DEST_EXISTS: " + name)
    shutil.copyfile(src, dest)
    done.add(name)
    print("COPIED:", name)
print("ISOLATED_COPY_OK")
