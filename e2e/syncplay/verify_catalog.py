#!/usr/bin/env python3
"""Check the scanned local catalog against its committed identity snapshot."""

from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

import setup


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot_files():
    return {
        str(path.relative_to(setup.CATALOG)): (path.stat().st_mtime_ns, digest(path))
        for path in setup.CATALOG.rglob("*") if path.is_file()
    }


def checked_items(user_id, token, library_id, types, expected):
    items = setup.api(
        f"/Users/{user_id}/Items?ParentId={library_id}&Recursive=true"
        f"&IncludeItemTypes={types}&Fields=Path,ProviderIds,MediaSources,Overview",
        token=token,
    )["Items"]
    keys = [setup.media_key(item) for item in items]
    counts = Counter(key for key in keys if key is not None)
    missing = sorted(set(expected) - counts.keys())
    duplicate = sorted(key for key, count in counts.items() if count > 1)
    if missing or duplicate:
        raise RuntimeError(f"Catalog scan mismatch: missing {missing[:10]}, duplicate {duplicate[:10]}")
    return {setup.media_key(item): item for item in items if setup.media_key(item) in expected}


def local_file(item):
    path = item.get("Path") or ""
    for mount, folder in (
        ("/media-movies/", "movies"), ("/media-shows/", "shows"), ("/media-music/", "music"),
    ):
        if path.startswith(mount):
            return setup.CATALOG / folder / path[len(mount):]
    raise RuntimeError(f"Unexpected catalog path for {item.get('Type')}")


def probe(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(result.stdout)


def silent(output):
    volume = re.search(r"max_volume: (-?\d+(?:\.\d+)?) dB", output)
    return "max_volume: -inf dB" in output or bool(volume and float(volume[1]) <= -80)


def check_media(items, video_digest):
    for key, item in items.items():
        path = local_file(item)
        if not path.is_file():
            raise RuntimeError(f"{key}: missing local media")
        info = probe(path)
        if abs(float(info["format"]["duration"]) - 20) > 0.15:
            raise RuntimeError(f"{key}: media is not 20 seconds")
        codecs = {stream["codec_name"] for stream in info["streams"]}
        if key.startswith(("movie:", "episode:")):
            if codecs != {"h264", "aac"} or digest(path) != video_digest:
                raise RuntimeError(f"{key}: video differs from the black/silent template")
        elif key.startswith("track:"):
            if codecs != {"flac"}:
                raise RuntimeError(f"{key}: audio is not FLAC")
            result = subprocess.run(
                ["ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect",
                 "-f", "null", "-"],
                capture_output=True, text=True, check=True,
            )
            if not silent(result.stderr):
                raise RuntimeError(f"{key}: audio is not silent")


def check_template():
    path = setup.CATALOG / "templates" / "black-silent.mp4"
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(path), "-vf", "blackdetect=d=19.8",
         "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    )
    if "black_start:0" not in result.stderr or not silent(result.stderr):
        raise RuntimeError("Video template is not 20 seconds of black and silent audio")
    return digest(path)


def report_enrichment(items, expected):
    missing_ids = []
    missing_artwork = []
    unverified_artwork = []
    missing_overview = []
    for key, item in items.items():
        provider_ids = item.get("ProviderIds") or {}
        for name, value in (expected[key].get("providerIds") or {}).items():
            if provider_ids.get(name) != value:
                missing_ids.append(f"{key}:{name}")
        if not item.get("ImageTags"):
            missing_artwork.append(key)
        else:
            unverified_artwork.append(key)
        if not item.get("Overview"):
            missing_overview.append(key)
    return {
        "providerIdMismatches": sorted(missing_ids),
        "missingArtwork": sorted(missing_artwork),
        "artworkSourceUnverified": sorted(unverified_artwork),
        "missingDescriptions": sorted(missing_overview),
        "gapCounts": {
            "providerIdMismatches": len(missing_ids),
            "missingArtwork": len(missing_artwork),
            "artworkSourceUnverified": len(unverified_artwork),
            "missingDescriptions": len(missing_overview),
        },
    }


def verify(credentials):
    inventory = setup.INVENTORY
    token = credentials["host"]["token"]
    user_id = credentials["host"]["userId"]
    views = setup.api(f"/Users/{user_id}/Views", token=token)["Items"]
    ids = {view["Name"]: view["Id"] for view in views}
    if len(ids) != len(views):
        raise RuntimeError("Duplicate libraries")
    if set(("SyncPlay Fixtures", "Movies", "Shows", "Music")) - ids.keys():
        raise RuntimeError("Missing catalog or SyncPlay library")
    fixtures = setup.api(
        f"/Users/{user_id}/Items?ParentId={ids['SyncPlay Fixtures']}"
        "&Recursive=true&IncludeItemTypes=Movie",
        token=token,
    )["Items"]
    if len(fixtures) != 3 or sorted(item["Name"] for item in fixtures) != [
        f"SyncPlay Clip {i}" for i in range(1, 4)
    ] or {item["Id"] for item in fixtures} != {item["id"] for item in credentials["items"]} or any(
        abs((item.get("RunTimeTicks") or 0) - 1200000000) > 10000000 for item in fixtures
    ):
        raise RuntimeError("SyncPlay fixtures changed")
    groups = {}
    for name, library, types in (
        ("movies", "Movies", "Movie"),
        ("shows", "Shows", "Series"),
        ("episodes", "Shows", "Episode"),
        ("tracks", "Music", "Audio"),
    ):
        expected = {entry["key"]: entry for entry in inventory[name]}
        groups[name] = checked_items(user_id, token, ids[library], types, expected)
    artists = {
        track["artistKey"]: {"providerIds": track["artistProviderIds"]}
        for track in inventory["tracks"]
    }
    albums = {
        track["albumKey"]: {"providerIds": track["albumProviderIds"]}
        for track in inventory["tracks"]
    }
    groups["artists"] = checked_items(user_id, token, ids["Music"], "MusicArtist", artists)
    groups["albums"] = checked_items(user_id, token, ids["Music"], "MusicAlbum", albums)
    if setup.episode_problems(groups["episodes"].values(), {e["key"]: e for e in inventory["episodes"]}):
        raise RuntimeError("Episode relationships differ from inventory")
    if setup.track_problems(groups["tracks"].values(), {e["key"]: e for e in inventory["tracks"]}):
        raise RuntimeError("Track relationships differ from inventory")
    check_media(groups["movies"] | groups["episodes"] | groups["tracks"], check_template())
    report = {}
    for name in groups:
        expected = (
            artists if name == "artists" else albums if name == "albums" else
            {entry["key"]: entry for entry in inventory[name]}
        )
        report[name] = {
            "scanned": len(groups[name]),
            **report_enrichment(groups[name], expected),
        }
    return report, {
        key: {
            field: (item.get("UserData") or {}).get(field)
            for field in ("Played", "PlaybackPositionTicks", "IsFavorite", "PlayCount")
        }
        for name in ("movies", "episodes", "tracks")
        for key, item in groups[name].items()
    }


def main():
    credentials = json.loads((setup.STATE / "credentials.json").read_text())
    before = snapshot_files()
    report, user_data = verify(credentials)
    if "--rerun" in sys.argv:
        subprocess.run([sys.executable, str(Path(setup.__file__))], check=True, capture_output=True)
        after_credentials = json.loads((setup.STATE / "credentials.json").read_text())
        after, after_user_data = verify(after_credentials)
        if snapshot_files() != before or after != report:
            raise RuntimeError("Rerun changed placeholder files or catalog")
        if after_user_data != user_data:
            changed = [
                (key, sorted(set((user_data[key] or {})) ^ set((after_user_data[key] or {}))))
                for key in user_data if user_data[key] != after_user_data.get(key)
            ]
            raise RuntimeError(f"Rerun changed user watch state: {changed[:5]}")
        if after_credentials["items"] != credentials["items"]:
            raise RuntimeError("Rerun changed SyncPlay fixtures")
        report["rerun"] = "unchanged"
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
