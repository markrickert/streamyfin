#!/usr/bin/env python3
"""Create an isolated local Jellyfin with generated public-domain test media."""

from collections import Counter
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree

ROOT = Path(__file__).resolve().parent
STATE = ROOT / ".state"
CATALOG = STATE / "catalog"
INVENTORY = json.loads(Path(os.environ.get("SYNCPLAY_INVENTORY_PATH") or ROOT / "inventory.json").read_text())
URL = f"http://127.0.0.1:{os.environ.get('SYNCPLAY_PORT', '18096')}"
PASSWORD = "SyncPlay-local-2026"
AUTH = 'MediaBrowser Client="SyncPlay E2E setup", Device="Local", DeviceId="syncplay-setup", Version="1.0"'


def api(path, method="GET", data=None, token=None):
    headers = {"Authorization": AUTH, "Content-Type": "application/json"}
    if token:
        headers["X-Emby-Token"] = token
    body = json.dumps(data).encode() if data is not None else None
    request = urllib.request.Request(URL + path, body, headers, method=method)
    with urllib.request.urlopen(request, timeout=30) as response:
        result = response.read()
        return json.loads(result) if result else None


def wait_for_server():
    for _ in range(90):
        try:
            info = api("/System/Info/Public")
            with urllib.request.urlopen(URL + "/health", timeout=5) as response:
                if response.read().decode() == "Healthy":
                    return info
        except (OSError, ValueError):
            # Not up yet, or up and answering with something else.
            pass
        time.sleep(2)
    raise RuntimeError("Jellyfin did not become ready within 180 seconds")


def generate_media():
    media = STATE / "media"
    media.mkdir(parents=True, exist_ok=True)
    for number, color in enumerate(("0x2563eb", "0x16a34a", "0xdc2626"), 1):
        title = f"SyncPlay Clip {number}"
        folder = media / title
        folder.mkdir(exist_ok=True)
        target = folder / f"{title}.mp4"
        if not target.exists() or target.stat().st_size == 0:
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", f"testsrc2=size=640x360:rate=24:duration=120",
                "-f", "lavfi", "-i", f"sine=frequency={330 + number * 110}:sample_rate=48000:duration=120",
                "-vf", f"drawbox=x=0:y=0:w=640:h=72:color={color}:t=fill",
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
                "-movflags", "+faststart", "-shortest", str(target),
            ], check=True)
        (folder / "movie.nfo").write_text(
            f"<movie><title>{title}</title><plot>Generated two-minute test pattern for local SyncPlay validation.</plot><year>2026</year></movie>\n"
        )


def manifest_id(entry):
    return entry["key"].split(":", 1)[1]


def nfo(root_name, entry):
    root = ElementTree.Element(root_name)
    ElementTree.SubElement(root, "title").text = entry["title"]
    if entry.get("year") is not None:
        ElementTree.SubElement(root, "year").text = str(entry["year"])
    for tag in ("season", "episode"):
        if entry.get(tag) is not None:
            ElementTree.SubElement(root, tag).text = str(entry[tag])
    for kind, value in entry.get("providerIds", {}).items():
        ElementTree.SubElement(root, "uniqueid", {"type": kind.lower()}).text = value
    return ElementTree.tostring(root, encoding="unicode") + "\n"


def write_nfo(target, content):
    if not target.exists() or target.read_text() != content:
        target.write_text(content)


def media_key(item):
    path = Path(item.get("Path") or "")
    if not item.get("Path"):
        return None
    if item["Type"] == "Movie":
        return f"movie:{path.stem}"
    if item["Type"] == "Series":
        return f"show:{path.name}"
    if item["Type"] == "Episode":
        parts = path.stem.split("_", 1)
        return f"episode:{parts[1]}" if len(parts) == 2 else None
    if item["Type"] == "Audio":
        parts = path.stem.split("_", 1)
        return f"track:{parts[1]}" if len(parts) == 2 else None
    if item["Type"] == "MusicAlbum":
        return f"album:{path.name}"
    if item["Type"] == "MusicArtist":
        return f"artist:{path.name}"
    return f"{item['Type']}:{path.name}"


def scan_running(token):
    tasks = api("/ScheduledTasks", token=token)
    return any(task.get("Name") == "Scan Media Library" and task.get("State") == "Running" for task in tasks)


def wait_for_items(user_id, library_id, include_types, expected_keys, token, validate=None):
    items = []
    keys = set()
    for _ in range(720):
        items = api(
            f"/Users/{user_id}/Items?ParentId={library_id}&Recursive=true&IncludeItemTypes={include_types}&Fields=Path,ProviderIds",
            token=token,
        )["Items"]
        key_list = [key for item in items if (key := media_key(item)) is not None]
        counts = Counter(key_list)
        duplicates = sorted(key for key, count in counts.items() if count > 1)
        if duplicates:
            raise RuntimeError("Duplicate scanned keys: " + ", ".join(duplicates[:5]))
        keys = set(key_list)
        if keys >= expected_keys:
            problems = validate(items) if validate else []
            running = scan_running(token)
            if not problems and not running:
                return items
            if problems and not running:
                raise RuntimeError("Scanned items differ from inventory: " + ", ".join(problems[:5]))
        time.sleep(5)
    missing = sorted(expected_keys - keys)
    raise RuntimeError(f"Scan missing {missing[:5]}")


def episode_problems(items, expected):
    return sorted(
        key
        for item in items
        if item["Type"] == "Episode"
        for key in [media_key(item)]
        if key in expected
        and (
            item.get("ParentIndexNumber") != expected[key]["season"]
            or item.get("IndexNumber") != expected[key]["episode"]
            or f"show:{Path(item.get('Path') or '').parent.parent.name}" != expected[key]["showKey"]
        )
    )


def track_problems(items, expected):
    return sorted(
        key
        for item in items
        if item["Type"] == "Audio"
        for key in [media_key(item)]
        if key in expected
        and (
            item.get("IndexNumber") != expected[key]["track"]
            or f"album:{Path(item.get('Path') or '').parent.name}" != expected[key]["albumKey"]
            or f"artist:{Path(item.get('Path') or '').parent.parent.name}" != expected[key]["artistKey"]
        )
    )


def report_provider_mismatches(items, entries):
    expected = {entry["key"]: (entry.get("providerIds") or {}) for entry in entries}
    mismatched = []
    for item in items:
        key = media_key(item)
        if key is None:
            continue
        offered = item.get("ProviderIds") or {}
        for name, value in (expected.get(key) or {}).items():
            if offered.get(name) != value:
                mismatched.append(f"{key}:{name}")
    if mismatched:
        print("Provider ID mismatches with manifest (reported, not failing): " + ", ".join(sorted(mismatched)))


def audio_tags(track):
    tags = {
        "title": track["title"],
        "artist": track["artist"],
        "album": track["album"],
        "album_artist": track["artist"],
        "track": str(track["track"]),
    }
    artist_ids = track.get("artistProviderIds") or {}
    album_ids = track.get("albumProviderIds") or {}
    if artist_ids.get("MusicBrainzArtist"):
        tags["MUSICBRAINZ_ALBUMARTISTID"] = artist_ids["MusicBrainzArtist"]
    if album_ids.get("MusicBrainzAlbum"):
        tags["MUSICBRAINZ_ALBUMID"] = album_ids["MusicBrainzAlbum"]
    if album_ids.get("MusicBrainzReleaseGroup"):
        tags["MUSICBRAINZ_RELEASEGROUPID"] = album_ids["MusicBrainzReleaseGroup"]
    return tags


def artist_nfo(track):
    root = ElementTree.Element("artist")
    ElementTree.SubElement(root, "name").text = track["artist"]
    mb_id = (track.get("artistProviderIds") or {}).get("MusicBrainzArtist")
    if mb_id:
        ElementTree.SubElement(root, "uniqueid", {"type": "musicbrainzartist"}).text = mb_id
    return ElementTree.tostring(root, encoding="unicode") + "\n"


def read_tags(target):
    output = subprocess.run(
        ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_entries", "format_tags", str(target)],
        capture_output=True, text=True, check=True,
    ).stdout
    tags = json.loads(output).get("format", {}).get("tags", {})
    return {key.lower(): str(value) for key, value in tags.items()}


def catalog_tracks():
    return INVENTORY["tracks"]


def generate_catalog():
    templates = CATALOG / "templates"
    movies = CATALOG / "movies"
    shows = CATALOG / "shows"
    music = CATALOG / "music"
    templates.mkdir(parents=True, exist_ok=True)
    movies.mkdir(exist_ok=True)
    shows.mkdir(exist_ok=True)
    music.mkdir(exist_ok=True)
    template = templates / "black-silent.mp4"
    if not template.exists() or template.stat().st_size == 0:
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=color=black:size=640x360:rate=24:duration=20",
            "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
            "-movflags", "+faststart", "-shortest", str(template),
        ], check=True)
    for movie in INVENTORY["movies"]:
        movie_id = manifest_id(movie)
        folder = movies / movie_id
        folder.mkdir(exist_ok=True)
        target = folder / f"{movie_id}.mp4"
        if not target.exists() or target.stat().st_size == 0:
            try:
                os.link(template, target)
            except OSError:
                shutil.copy2(template, target)
        write_nfo(folder / "movie.nfo", nfo("movie", movie))
    for show in INVENTORY["shows"]:
        folder = shows / manifest_id(show)
        folder.mkdir(exist_ok=True)
        write_nfo(folder / "tvshow.nfo", nfo("tvshow", show))
    for episode in INVENTORY["episodes"]:
        show_id = episode["showKey"].split(":", 1)[1]
        season = shows / show_id / f"Season {episode['season']:02d}"
        season.mkdir(parents=True, exist_ok=True)
        stem = f"{episode['episode']:02d}_{manifest_id(episode)}"
        target = season / f"{stem}.mp4"
        if not target.exists() or target.stat().st_size == 0:
            try:
                os.link(template, target)
            except OSError:
                shutil.copy2(template, target)
        write_nfo(season / f"{stem}.nfo", nfo("episodedetails", episode))
    audio_template = templates / "silent.flac"
    if not audio_template.exists() or audio_template.stat().st_size == 0:
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-t", "20", "-c:a", "flac", str(audio_template),
        ], check=True)
    artists = {track["artistKey"]: track for track in INVENTORY["tracks"]}
    for track in artists.values():
        folder = music / track["artistKey"].split(":", 1)[1]
        folder.mkdir(exist_ok=True)
        write_nfo(folder / "artist.nfo", artist_nfo(track))
    for track in catalog_tracks():
        folder = music / track["artistKey"].split(":", 1)[1] / track["albumKey"].split(":", 1)[1]
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / f"{track['track']:02d}_{manifest_id(track)}.flac"
        desired = audio_tags(track)
        if (not target.exists() or target.stat().st_size == 0
                or any(read_tags(target).get(key.lower()) != value for key, value in desired.items())):
            temp = target.with_name(target.stem + ".tmp" + target.suffix)
            try:
                subprocess.run([
                    "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                    "-i", str(audio_template), "-c", "copy",
                    *[arg for key, value in desired.items() for arg in ("-metadata", f"{key}={value}")],
                    str(temp),
                ], check=True)
                os.replace(temp, target)
            finally:
                temp.unlink(missing_ok=True)


def main():
    generate_media()
    generate_catalog()
    (STATE / "config").mkdir(exist_ok=True)
    (STATE / "cache").mkdir(exist_ok=True)
    subprocess.run(["docker", "compose", "-f", str(ROOT / "compose.yml"), "up", "-d"], check=True)
    info = wait_for_server()
    if not info.get("StartupWizardCompleted"):
        api("/Startup/Configuration", "POST", {
            "ServerName": "Streamyfin SyncPlay E2E", "UICulture": "en-US",
            "MetadataCountryCode": "US", "PreferredMetadataLanguage": "en",
        })
        api("/Startup/User")
        api("/Startup/User", "POST", {"Name": "syncplay-host", "Password": PASSWORD})
        # The host-only Docker port is local. Remote-access permission allows the
        # container's bridged gateway to authenticate browser/simulator clients.
        api("/Startup/RemoteAccess", "POST", {"EnableRemoteAccess": True, "EnableAutomaticPortMapping": False})
        api("/Startup/Complete", "POST")
    host = api("/Users/AuthenticateByName", "POST", {"Username": "syncplay-host", "Pw": PASSWORD})
    token = host["AccessToken"]
    users = api("/Users", token=token)
    guest = next((user for user in users if user["Name"] == "syncplay-guest"), None)
    if not guest:
        guest = api("/Users/New", "POST", {"Name": "syncplay-guest", "Password": PASSWORD}, token)
    for user in (host["User"], guest):
        policy = dict(user.get("Policy", {}))
        policy.update({"EnableAllFolders": True, "EnableMediaPlayback": True, "SyncPlayAccess": "CreateAndJoinGroups"})
        api(f"/Users/{user['Id']}/Policy", "POST", policy, token)
    folders = api("/Library/VirtualFolders", token=token)
    if not any(folder["Name"] == "SyncPlay Fixtures" for folder in folders):
        query = urllib.parse.urlencode({"name": "SyncPlay Fixtures", "collectionType": "movies", "refreshLibrary": "true"})
        api("/Library/VirtualFolders?" + query, "POST", {
            "LibraryOptions": {
                "PathInfos": [{"Path": "/media"}], "EnableRealtimeMonitor": False,
                "EnableInternetProviders": False, "EnableChapterImageExtraction": False,
                "EnableTrickplayImageExtraction": False,
                "TypeOptions": [{"Type": "Movie", "MetadataFetchers": [], "ImageFetchers": []}],
            }
        }, token)
    if not any(folder["Name"] == "Movies" for folder in folders):
        query = urllib.parse.urlencode({"name": "Movies", "collectionType": "movies", "refreshLibrary": "true"})
        api("/Library/VirtualFolders?" + query, "POST", {
            "LibraryOptions": {
                "PathInfos": [{"Path": "/media-movies"}], "EnableRealtimeMonitor": False,
                "EnableInternetProviders": True,
            }
        }, token)
        folders = api("/Library/VirtualFolders", token=token)
    movies_id = next(folder["ItemId"] for folder in folders if folder["Name"] == "Movies")
    if not any(folder["Name"] == "Shows" for folder in folders):
        query = urllib.parse.urlencode({"name": "Shows", "collectionType": "tvshows", "refreshLibrary": "true"})
        api("/Library/VirtualFolders?" + query, "POST", {
            "LibraryOptions": {
                "PathInfos": [{"Path": "/media-shows"}], "EnableRealtimeMonitor": False,
                "EnableInternetProviders": True,
            }
        }, token)
        folders = api("/Library/VirtualFolders", token=token)
    shows_id = next(folder["ItemId"] for folder in folders if folder["Name"] == "Shows")
    if not any(folder["Name"] == "Music" for folder in folders):
        query = urllib.parse.urlencode({"name": "Music", "collectionType": "music", "refreshLibrary": "true"})
        api("/Library/VirtualFolders?" + query, "POST", {
            "LibraryOptions": {
                "PathInfos": [{"Path": "/media-music"}], "EnableRealtimeMonitor": False,
                "EnableInternetProviders": True,
            }
        }, token)
        folders = api("/Library/VirtualFolders", token=token)
    music_id = next(folder["ItemId"] for folder in folders if folder["Name"] == "Music")
    api("/Library/Refresh", "POST", token=token)
    views = api(f"/Users/{host['User']['Id']}/Views", token=token)["Items"]
    fixture_id = next(view["Id"] for view in views if view["Name"] == "SyncPlay Fixtures")
    items = []
    for _ in range(90):
        items = api(f"/Users/{host['User']['Id']}/Items?ParentId={fixture_id}&Recursive=true&IncludeItemTypes=Movie&Fields=MediaSources", token=token)["Items"]
        if len(items) == 3:
            break
        time.sleep(2)
    if len(items) != 3 or {item['Name'] for item in items} != {f'SyncPlay Clip {number}' for number in range(1, 4)} or any(abs((item.get('RunTimeTicks') or 0) - 1200000000) > 10000000 for item in items):
        raise RuntimeError("Expected the three original two-minute SyncPlay clips after scanning")
    scanned_movies = wait_for_items(
        host["User"]["Id"], movies_id, "Movie",
        {movie["key"] for movie in INVENTORY["movies"]}, token,
    )
    expected_episodes = {episode["key"]: episode for episode in INVENTORY["episodes"]}
    scanned_shows = wait_for_items(
        host["User"]["Id"], shows_id, "Series,Episode",
        {show["key"] for show in INVENTORY["shows"]} | {episode["key"] for episode in INVENTORY["episodes"]},
        token, validate=lambda items: episode_problems(items, expected_episodes),
    )
    tracks = catalog_tracks()
    expected_tracks = {track["key"]: track for track in tracks}
    scanned_music = wait_for_items(
        host["User"]["Id"], music_id, "Audio,MusicAlbum,MusicArtist",
        {track["key"] for track in tracks} | {track["albumKey"] for track in tracks},
        token, validate=lambda items: track_problems(items, expected_tracks),
    )
    report_provider_mismatches(
        scanned_movies + scanned_shows + scanned_music,
        INVENTORY["movies"] + INVENTORY["shows"] + INVENTORY["episodes"]
        + [{"key": track["albumKey"], "providerIds": track.get("albumProviderIds") or {}} for track in tracks],
    )
    expected_artists = {
        track["artistKey"]: (track.get("artistProviderIds") or {}).get("MusicBrainzArtist")
        for track in tracks
    }
    scanned_artists = {
        (item.get("ProviderIds") or {}).get("MusicBrainzArtist")
        for item in scanned_music if item["Type"] == "MusicArtist"
    }
    missing_artists = sorted(key for key, mb_id in expected_artists.items() if mb_id and mb_id not in scanned_artists)
    if missing_artists:
        print("Artist MusicBrainz IDs missing on scanned artists (reported, not failing): " + ", ".join(missing_artists))
    guest_auth = api("/Users/AuthenticateByName", "POST", {"Username": "syncplay-guest", "Pw": PASSWORD})
    credentials = {
        "url": URL, "serverVersion": info["Version"], "password": PASSWORD,
        "host": {"name": "syncplay-host", "userId": host["User"]["Id"], "token": token},
        "guest": {"name": "syncplay-guest", "userId": guest["Id"], "token": guest_auth["AccessToken"]},
        "items": [{"id": item["Id"], "name": item["Name"], "durationTicks": item.get("RunTimeTicks")} for item in items],
    }
    credentials_path = STATE / "credentials.json"
    credentials_path.write_text(json.dumps(credentials, indent=2) + "\n")
    credentials_path.chmod(0o600)
    print(json.dumps({"url": URL, "users": ["syncplay-host", "syncplay-guest"], "password": PASSWORD, "items": credentials["items"], "credentialsFile": str(credentials_path)}, indent=2))


if __name__ == "__main__":
    main()
