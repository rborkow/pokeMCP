"""Bounded, resumable public Showdown M-D replay sample for offline evaluation."""

import collections
import datetime as dt
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request

FORMAT = "gen9championsvgc2026regmdbo3"
HOST = "https://replay.pokemonshowdown.com/"
START = dt.datetime(2026, 12, 2, tzinfo=dt.timezone.utc)
DAYS = 12
LIMIT = 9
SALT = "coach-md-20261214"
last_request = 0.0


def digest(value):
    return hashlib.sha256(f"{SALT}/{value}".encode()).hexdigest()


def get(path):
    global last_request
    for attempt in range(5):
        time.sleep(max(0, last_request + 1.25 - time.monotonic()))
        last_request = time.monotonic()
        req = urllib.request.Request(
            HOST + path, headers={"User-Agent": "pokeMCP-replay-research/1.0"}
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as response:
                return json.loads(response.read(4 * 1024 * 1024))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code not in (408, 429, 500, 502, 503, 504):
                raise
            wait = max(15 * 2**attempt, int(error.headers.get("Retry-After", "0")))
        except (TimeoutError, urllib.error.URLError, json.JSONDecodeError):
            wait = 10 * 2**attempt
        print(f"Backoff {wait}s", flush=True)
        time.sleep(wait)
    raise RuntimeError("Replay service unavailable. Rerun to resume.")


def public(row):
    return (
        not row.get("password")
        and row.get("private") in (None, False, 0, "0")
        and re.fullmatch(FORMAT + r"-[0-9]+", row.get("id", ""))
        and len(row.get("players", [])) == 2
    )


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, separators=(",", ":")))
    tmp.replace(path)


def sample(directory):
    seen = set()
    by_player = collections.Counter()
    chosen = []
    for index in range(DAYS * 4):
        before = int((START + dt.timedelta(hours=6 * (index + 1))).timestamp())
        manifest = directory / f"_window-{index:02}.json"
        if not manifest.exists():
            rows = get(f"search.json?format={FORMAT}&before={before}")
            if not isinstance(rows, list):
                raise RuntimeError("Missing replay search window")
            if not rows:
                print(f"No public games before window {index}", flush=True)
            groups = collections.defaultdict(list)
            for row in rows:
                if not public(row) or not before - 21600 <= row["uploadtime"] <= before:
                    continue
                pair = tuple(
                    sorted(
                        digest(re.sub("[^a-z0-9]", "", p.lower()))
                        for p in row["players"]
                    )
                )
                groups[pair].append(row["id"])
            write_json(manifest, list(groups.items()))
        groups = json.loads(manifest.read_text())
        take = 0
        for pair, ids in sorted(
            groups, key=lambda x: digest(str(index) + "/" + "/".join(x[0]))
        ):
            key = tuple(pair)
            if (
                key in seen
                or any(by_player[p] >= 4 for p in pair)
                or not 2 <= len(ids) <= 3
            ):
                continue
            seen.add(key)
            by_player.update(pair)
            chosen.extend(ids)
            take += 1
            if take == LIMIT:
                break
    return sorted(set(chosen), key=digest)


def main():
    os.umask(0o077)
    directory = Path(sys.argv[1]).resolve()
    if directory.is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Choose a private directory outside this checkout")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.stat().st_mode & 0o077:
        raise ValueError("Choose a private directory with mode 0700")
    ids = sample(directory)
    if not ids:
        raise RuntimeError("No public games found")
    print(
        f"{len(ids)} public games selected, fingerprint {digest(','.join(ids))}",
        flush=True,
    )
    skipped = set()
    for i, rid in enumerate(ids, 1):
        if not re.fullmatch(FORMAT + r"-[0-9]+", rid):
            raise ValueError("Invalid id in cached index")
        dest = directory / (rid + ".json.gz")
        if not dest.exists():
            data = get(rid + ".json")
            if (
                not data
                or not public(data)
                or data["id"] != rid
                or data.get("formatid") != FORMAT
            ):
                skipped.add(rid)
                continue
            row = {
                k: data[k]
                for k in ("id", "formatid", "uploadtime", "log", "players", "rating")
                if k in data
            }
            # Keep battle protocol and set metadata. Drop chat and spectator activity.
            row["log"] = "\n".join(
                line
                for line in row["log"].splitlines()
                if not re.match(r"^\|(?:c:?|chat:?|j|J|l|L|n|N|pm|chatmsg)\|", line)
            )
            tmp = dest.with_suffix(".tmp")
            tmp.write_bytes(gzip.compress(json.dumps(row).encode(), mtime=0))
            tmp.replace(dest)
        if i % 50 == 0:
            print(f"{i} of {len(ids)}, unavailable {len(skipped)}", flush=True)
    write_json(
        directory / "_sample.json",
        {
            "format": FORMAT,
            "firstDay": START.date().isoformat(),
            "days": DAYS,
            "perWindow": LIMIT,
            "games": len(ids) - len(skipped),
            "unavailable": len(skipped),
            "idsDigest": digest(",".join(sorted(set(ids) - skipped))),
        },
    )
    print(f"Done. {len(ids)-len(skipped)} games", flush=True)


if __name__ == "__main__":
    main()
