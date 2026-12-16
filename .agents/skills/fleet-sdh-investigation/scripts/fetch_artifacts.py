#!/usr/bin/env python3
"""Download upload.elastic.co artifacts referenced in SDH issue text.

Support posts artifacts in two layouts. One-line command:
    curl -s -L -H "Authorization: <token>" -o '<file>' "https://upload.elastic.co/d/<hash>"
or a block:
    File name: <file>
    You can download the file here: https://upload.elastic.co/d/<hash>.
    Use this Authorization Token: <token>
The token is per upload. This script NEVER executes issue text: it extracts the token, URL and
filename with strict patterns, then runs curl with fixed arguments. Tokens are never printed,
logged, or written to the manifest.

Usage:
    fetch_artifacts.py --dest DIR [--text-file FILE ...] [--dry-run] [--max-bytes N]
Reads issue/comment text from --text-file (repeatable) or stdin. Writes DIR/manifest.json.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

URL_RE = re.compile(r"https://upload\.elastic\.co/d/([0-9a-f]{16,128})")
TOKEN_RE = re.compile(r"Authorization(?:\s+Token)?:\s*([A-Za-z0-9_\-]{8,128})", re.IGNORECASE)
FILE_NAME_RE = re.compile(r"^\s*File name:\s*(.+?)\s*$", re.IGNORECASE)
TOKEN_WINDOW_LINES = 2
NAME_RE = re.compile(r"""-o\s+(?:'([^']+)'|"([^"]+)"|(\S+))""")
SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._ \-]")

DEFAULT_MAX_BYTES = 500 * 1024 * 1024
MAX_UNZIPPED_BYTES = 2 * 1024 * 1024 * 1024
MAX_ZIP_MEMBERS = 5000


def safe_name(raw, fallback):
    base = os.path.basename((raw or "").replace("\\", "/"))
    base = SAFE_NAME_RE.sub("_", base).lstrip(". ")[:120]
    return base or fallback


def parse_entries(text):
    """Return one entry per distinct upload hash: {hash, token|None, name}."""
    entries = {}
    pending_name = None
    current = None
    current_line = -1
    for index, line in enumerate(text.splitlines()):
        file_name_match = FILE_NAME_RE.match(line)
        if file_name_match:
            # A "File name:" line starts a new block; a trailing "(note)" is not part of the name.
            pending_name = safe_name(re.sub(r"\(.*$", "", file_name_match.group(1)).strip(), "")
            current = None
            continue
        token_match = TOKEN_RE.search(line)
        url_match = URL_RE.search(line)
        if url_match:
            digest = url_match.group(1)
            name_match = NAME_RE.search(line)
            raw_name = next((g for g in name_match.groups() if g), None) if name_match else None
            entry = entries.setdefault(digest, {"hash": digest, "token": None, "name": None})
            if raw_name and not entry["name"]:
                entry["name"] = safe_name(raw_name, digest[:8] + ".bin")
            if pending_name and not entry["name"]:
                entry["name"] = pending_name
            pending_name = None
            if token_match and not entry["token"]:
                entry["token"] = token_match.group(1)
            current, current_line = entry, index
        elif token_match and current and not current["token"] and index - current_line <= TOKEN_WINDOW_LINES:
            current["token"] = token_match.group(1)
    for entry in entries.values():
        entry["name"] = entry["name"] or digest_name(entry["hash"])
    return list(entries.values())


def digest_name(digest):
    return digest[:8] + ".bin"


def unique_path(dest, name):
    path = os.path.join(dest, name)
    stem, ext = os.path.splitext(name)
    counter = 1
    while os.path.exists(path):
        path = os.path.join(dest, f"{stem}_{counter}{ext}")
        counter += 1
    return path


def download(entry, path, max_bytes):
    # The header goes through a 0600 temp file so the token never appears in argv / ps output.
    with tempfile.NamedTemporaryFile("w", delete=False, suffix=".hdr") as header_file:
        os.chmod(header_file.name, 0o600)
        header_file.write(f"Authorization: {entry['token']}\n")
    try:
        result = subprocess.run(
            [
                "curl", "-sS", "-L", "--max-time", "600",
                "--max-filesize", str(max_bytes),
                "-H", f"@{header_file.name}",
                "-o", path,
                "-w", "%{http_code}",
                f"https://upload.elastic.co/d/{entry['hash']}",
            ],
            capture_output=True, text=True,
        )
    finally:
        os.unlink(header_file.name)
    http_code = (result.stdout or "").strip()[-3:]
    if result.returncode != 0 or http_code != "200":
        if os.path.exists(path):
            os.unlink(path)
        # Report only the status: curl's own error text is never printed.
        return f"http_{http_code}" if http_code.isdigit() and http_code != "000" else f"curl_exit_{result.returncode}"
    return "downloaded"


def extract_zip(path):
    """Extract a zip next to itself, refusing path traversal and oversized archives."""
    target = path[:-4] if path.lower().endswith(".zip") else path + "_extracted"
    root = os.path.realpath(target)
    try:
        with zipfile.ZipFile(path) as archive:
            members = archive.infolist()
            if len(members) > MAX_ZIP_MEMBERS or sum(m.file_size for m in members) > MAX_UNZIPPED_BYTES:
                return None, "zip_too_large"
            for member in members:
                resolved = os.path.realpath(os.path.join(root, member.filename))
                if resolved != root and not resolved.startswith(root + os.sep):
                    return None, "zip_path_traversal"
            archive.extractall(root)
    except zipfile.BadZipFile:
        return None, "not_a_zip"
    return target, "extracted"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dest", required=True)
    parser.add_argument("--text-file", action="append", default=[])
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--max-bytes", type=int, default=DEFAULT_MAX_BYTES)
    args = parser.parse_args()

    text = "\n".join(open(f, encoding="utf-8", errors="replace").read() for f in args.text_file)
    if not args.text_file:
        text = sys.stdin.read()

    os.makedirs(args.dest, exist_ok=True)
    manifest = []
    for entry in parse_entries(text):
        record = {"name": entry["name"], "hash_prefix": entry["hash"][:8], "has_token": bool(entry["token"])}
        existing = os.path.join(args.dest, entry["name"])
        if not entry["token"]:
            record["status"] = "no_token"
        elif args.dry_run:
            record["status"] = "would_download"
        elif os.path.exists(existing):
            record["status"] = "already_present"
            record["path"] = existing
        else:
            path = unique_path(args.dest, entry["name"])
            record["status"] = download(entry, path, args.max_bytes)
            if record["status"] == "downloaded":
                record["path"] = path
                record["bytes"] = os.path.getsize(path)
                if path.lower().endswith(".zip"):
                    extracted, zip_status = extract_zip(path)
                    record["extract"] = zip_status
                    if extracted:
                        record["extracted_to"] = extracted
        manifest.append(record)

    with open(os.path.join(args.dest, "manifest.json"), "w") as out:
        json.dump(manifest, out, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
