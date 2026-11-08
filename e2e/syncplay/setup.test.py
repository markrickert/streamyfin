#!/usr/bin/env python3
"""Checks setup.py keeps credentials.json scoped to the SyncPlay Fixtures library
and materializes the Movies catalog entry."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.parse
import xml.etree.ElementTree as ElementTree
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parent
STATE = ROOT / ".state"
CREDENTIALS = STATE / "credentials.json"
CATALOG = STATE / "catalog"
INVENTORY = json.loads((ROOT / "inventory.json").read_text())

HOST = {"Id": "host-user-id", "Name": "syncplay-host", "Policy": {}}
GUEST = {"Id": "guest-user-id", "Name": "syncplay-guest", "Policy": {}}
CLIPS = [
    {"Id": f"clip-{number}", "Type": "Movie", "Name": f"SyncPlay Clip {number}", "RunTimeTicks": 1200000000}
    for number in range(1, 4)
]
FIXTURES_LIBRARY = {"Id": "fixtures-library-id", "Name": "SyncPlay Fixtures"}
MOVIES_LIBRARY = {"Id": "movies-library-id", "Name": "Movies"}
SHOWS_LIBRARY = {"Id": "shows-library-id", "Name": "Shows"}
MUSIC_LIBRARY = {"Id": "music-library-id", "Name": "Music"}


def manifest_id(entry):
    return entry["key"].split(":", 1)[1]


def scanned_catalog():
    movies = [
        {
            "Id": f"jellyfin-{manifest_id(movie)}", "Type": "Movie", "Name": movie["title"],
            "Path": f"/media-movies/{manifest_id(movie)}/{manifest_id(movie)}.mp4",
            "ProviderIds": movie.get("providerIds") or {},
            "RunTimeTicks": 200000000,
        }
        for movie in INVENTORY["movies"]
    ]
    shows = [
        {
            "Id": f"jellyfin-{manifest_id(show)}", "Type": "Series", "Name": show["title"],
            "Path": f"/media-shows/{manifest_id(show)}",
            "ProviderIds": show.get("providerIds") or {},
        }
        for show in INVENTORY["shows"]
    ]
    episodes = [
        {
            "Id": f"jellyfin-{manifest_id(episode)}", "Type": "Episode", "Name": episode["title"],
            "Path": f"/media-shows/{episode['showKey'].split(':', 1)[1]}/Season {episode['season']:02d}/{episode['episode']:02d}_{manifest_id(episode)}.mp4",
            "ProviderIds": episode.get("providerIds") or {},
            "ParentIndexNumber": episode["season"], "IndexNumber": episode["episode"],
            "RunTimeTicks": 200000000,
        }
        for episode in INVENTORY["episodes"]
    ]
    tracks = [
        {
            "Id": f"jellyfin-{manifest_id(track)}", "Type": "Audio", "Name": track["title"],
            "Path": f"/media-music/{track['artistKey'].split(':', 1)[1]}/{track['albumKey'].split(':', 1)[1]}/{track['track']:02d}_{manifest_id(track)}.flac",
            "ProviderIds": track.get("providerIds") or {},
            "IndexNumber": track["track"], "RunTimeTicks": 200000000,
        }
        for track in INVENTORY["tracks"]
    ]
    albums = {
        track["albumKey"]: {
            "Id": f"jellyfin-{track['albumKey'].split(':', 1)[1]}", "Type": "MusicAlbum", "Name": track["album"],
            "Path": f"/media-music/{track['artistKey'].split(':', 1)[1]}/{track['albumKey'].split(':', 1)[1]}",
            "ProviderIds": track.get("albumProviderIds") or {},
        }
        for track in INVENTORY["tracks"]
    }
    artists = {
        track["artistKey"]: {
            "Id": f"jellyfin-{track['artistKey'].split(':', 1)[1]}", "Type": "MusicArtist", "Name": track["artist"],
            "ProviderIds": track.get("artistProviderIds") or {},
        }
        for track in INVENTORY["tracks"]
    }
    return movies, shows + episodes, tracks + list(albums.values()) + list(artists.values())


class FakeJellyfin(BaseHTTPRequestHandler):
    def _send(self, payload, status=200, content_type="application/json"):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        state = self.server.state
        if parsed.path == "/health":
            self._send(b"Healthy", content_type="text/plain")
            return
        if parsed.path == "/System/Info/Public":
            self._send({"StartupWizardCompleted": True, "Version": "10.11.11"})
            return
        if parsed.path == "/Users":
            self._send([HOST, GUEST])
            return
        if parsed.path == "/Library/VirtualFolders":
            self._send([{"Name": library["Name"], "ItemId": library["Id"]} for library in state["libraries"]])
            return
        if parsed.path == "/ScheduledTasks":
            self._send([{"Name": "Scan Media Library", "State": "Idle"}])
            return
        if parsed.path == f"/Users/{HOST['Id']}/Views":
            self._send({"Items": state["libraries"]})
            return
        if parsed.path == f"/Users/{HOST['Id']}/Items":
            parent = urllib.parse.parse_qs(parsed.query).get("ParentId", [None])[0]
            self._send({"Items": state["items"].get(parent, [])})
            return
        self._send({"error": parsed.path}, status=404)

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        state = self.server.state
        if parsed.path == "/Users/AuthenticateByName":
            self._send({"AccessToken": "fake-token", "User": HOST})
            return
        if parsed.path == "/Library/VirtualFolders":
            query = urllib.parse.parse_qs(parsed.query)
            body = json.loads(raw) if raw else {}
            library_id = f"created-library-{len(state['created']) + 1}"
            state["created"].append({"name": query["name"][0], "collectionType": (query.get("collectionType") or [None])[0], "body": body})
            state["libraries"].append({"Id": library_id, "Name": query["name"][0]})
            paths = body.get("LibraryOptions", {}).get("PathInfos") or [{}]
            state["items"][library_id] = list(state["pathItems"].get(paths[0].get("Path"), []))
            self._send({})
            return
        self._send({})

    def log_message(self, *args):
        pass


def fake_server(libraries, items, path_items=None):
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeJellyfin)
    server.state = {
        "libraries": [dict(library) for library in libraries],
        "items": {key: list(value) for key, value in items.items()},
        "pathItems": path_items or {},
        "created": [],
    }
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def run_setup(port, stub_ffmpeg=False, extra_env=None):
    with tempfile.TemporaryDirectory() as stubs:
        docker = Path(stubs) / "docker"
        docker.write_text("#!/bin/sh\nexit 0\n")
        docker.chmod(0o755)
        if stub_ffmpeg:
            ffmpeg = Path(stubs) / "ffmpeg"
            ffmpeg.write_text('#!/bin/sh\nfor last; do :; done\n: > "$last"\n')
            ffmpeg.chmod(0o755)
        env = dict(os.environ)
        env["PATH"] = stubs + os.pathsep + env["PATH"]
        env["SYNCPLAY_PORT"] = str(port)
        env.update(extra_env or {})
        return subprocess.run(
            [sys.executable, str(ROOT / "setup.py")],
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )


def keep_credentials(original):
    def restore():
        if original is None:
            CREDENTIALS.unlink(missing_ok=True)
        else:
            CREDENTIALS.write_bytes(original)
            CREDENTIALS.chmod(0o600)
    return restore


class SetupCredentialsTest(unittest.TestCase):
    def test_credentials_only_list_syncplay_fixture_clips(self):
        movies, shows, music = scanned_catalog()
        server = fake_server(
            [FIXTURES_LIBRARY, MOVIES_LIBRARY, SHOWS_LIBRARY, MUSIC_LIBRARY],
            {
                None: CLIPS + movies,
                FIXTURES_LIBRARY["Id"]: CLIPS,
                MOVIES_LIBRARY["Id"]: movies,
                SHOWS_LIBRARY["Id"]: shows,
                MUSIC_LIBRARY["Id"]: music,
            },
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1], stub_ffmpeg=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            credentials = json.loads(CREDENTIALS.read_text())
            self.assertEqual(
                sorted(item["name"] for item in credentials["items"]),
                [f"SyncPlay Clip {number}" for number in range(1, 4)],
            )
            self.assertEqual(
                [item["durationTicks"] for item in credentials["items"]],
                [1200000000] * 3,
            )
        finally:
            server.shutdown()
            server.server_close()
            restore()


class SetupCatalogTest(unittest.TestCase):
    def test_movies_library_browses_full_inventory(self):
        movies, shows, music = scanned_catalog()
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertEqual(result.returncode, 0, result.stderr)

            created = [entry for entry in server.state["created"] if entry["name"] == "Movies"]
            self.assertEqual(len(created), 1)
            options = created[0]["body"]["LibraryOptions"]
            self.assertEqual(options["PathInfos"], [{"Path": "/media-movies"}])
            self.assertTrue(options.get("EnableInternetProviders"))
            movie_options = next((t for t in options.get("TypeOptions", []) if t["Type"] == "Movie"), None)
            self.assertFalse(movie_options and movie_options["MetadataFetchers"] == [])

            movies_dir = CATALOG / "movies"
            self.assertEqual(
                {path.name for path in movies_dir.iterdir() if path.is_dir()},
                {manifest_id(movie) for movie in INVENTORY["movies"]},
            )
            escapable = next(
                (m for m in INVENTORY["movies"] if '"' in m["title"] or "&" in m["title"] or "<" in m["title"]),
                INVENTORY["movies"][0],
            )
            for movie in (INVENTORY["movies"][0], escapable, INVENTORY["movies"][-1]):
                movie_id = manifest_id(movie)
                target = movies_dir / movie_id / f"{movie_id}.mp4"
                self.assertTrue(target.exists() and target.stat().st_size > 0, movie["key"])
                nfo = ElementTree.parse(movies_dir / movie_id / "movie.nfo").getroot()
                self.assertEqual(nfo.findtext("title"), movie["title"])
                self.assertEqual(nfo.findtext("year"), str(movie["year"]))
                self.assertEqual(
                    {unique.get("type"): unique.text for unique in nfo.findall("uniqueid")},
                    {kind.lower(): value for kind, value in movie["providerIds"].items()},
                )

            template = CATALOG / "templates" / "black-silent.mp4"
            self.assertTrue(template.exists() and template.stat().st_size > 0)
            sample = movies_dir / manifest_id(INVENTORY["movies"][0]) / f"{manifest_id(INVENTORY['movies'][0])}.mp4"
            before = sample.read_bytes()

            credentials = json.loads(CREDENTIALS.read_text())
            self.assertEqual(
                sorted(item["name"] for item in credentials["items"]),
                [f"SyncPlay Clip {number}" for number in range(1, 4)],
            )

            rerun = run_setup(server.server_address[1])
            self.assertEqual(rerun.returncode, 0, rerun.stderr)
            self.assertEqual(len([entry for entry in server.state["created"] if entry["name"] == "Movies"]), 1)
            self.assertEqual(sample.read_bytes(), before)
        finally:
            server.shutdown()
            server.server_close()
            restore()

    def test_provider_mismatch_reported_not_failed(self):
        movies, shows, music = scanned_catalog()
        movies[0]["ProviderIds"] = {"Imdb": "tt0000000", "Tmdb": "0"}
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Provider ID mismatches", result.stdout)
            self.assertIn(INVENTORY["movies"][0]["key"], result.stdout)
        finally:
            server.shutdown()
            server.server_close()
            restore()


class SetupShowsTest(unittest.TestCase):
    def test_shows_library_browses_full_inventory(self):
        movies, shows, music = scanned_catalog()
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertEqual(result.returncode, 0, result.stderr)

            created = [entry for entry in server.state["created"] if entry["name"] == "Shows"]
            self.assertEqual(len(created), 1)
            self.assertEqual(created[0]["collectionType"], "tvshows")
            options = created[0]["body"]["LibraryOptions"]
            self.assertEqual(options["PathInfos"], [{"Path": "/media-shows"}])
            self.assertTrue(options.get("EnableInternetProviders"))

            shows_dir = CATALOG / "shows"
            self.assertEqual(
                {path.name for path in shows_dir.iterdir() if path.is_dir()},
                {manifest_id(show) for show in INVENTORY["shows"]},
            )
            for show in (INVENTORY["shows"][0], INVENTORY["shows"][-1]):
                show_dir = shows_dir / manifest_id(show)
                tvshow = ElementTree.parse(show_dir / "tvshow.nfo").getroot()
                self.assertEqual(tvshow.tag, "tvshow")
                self.assertEqual(tvshow.findtext("title"), show["title"])
                self.assertEqual(tvshow.findtext("year"), str(show["year"]))
                self.assertEqual(
                    {unique.get("type"): unique.text for unique in tvshow.findall("uniqueid")},
                    {kind.lower(): value for kind, value in show["providerIds"].items()},
                )
            for episode in (INVENTORY["episodes"][0], INVENTORY["episodes"][-1]):
                episode_id = manifest_id(episode)
                show_id = episode["showKey"].split(":", 1)[1]
                season_dir = shows_dir / show_id / f"Season {episode['season']:02d}"
                stem = f"{episode['episode']:02d}_{episode_id}"
                target = season_dir / f"{stem}.mp4"
                self.assertTrue(target.exists() and target.stat().st_size > 0, episode["key"])
                nfo = ElementTree.parse(season_dir / f"{stem}.nfo").getroot()
                self.assertEqual(nfo.tag, "episodedetails")
                self.assertEqual(nfo.findtext("title"), episode["title"])
                self.assertEqual(nfo.findtext("season"), str(episode["season"]))
                self.assertEqual(nfo.findtext("episode"), str(episode["episode"]))
                self.assertEqual(
                    {unique.get("type"): unique.text for unique in nfo.findall("uniqueid")},
                    {kind.lower(): value for kind, value in episode["providerIds"].items()},
                )
            sample = shows_dir / manifest_id(INVENTORY["shows"][0]) / "tvshow.nfo"
            before = sample.read_bytes()

            credentials = json.loads(CREDENTIALS.read_text())
            self.assertEqual(
                sorted(item["name"] for item in credentials["items"]),
                [f"SyncPlay Clip {number}" for number in range(1, 4)],
            )

            rerun = run_setup(server.server_address[1])
            self.assertEqual(rerun.returncode, 0, rerun.stderr)
            self.assertEqual(len([entry for entry in server.state["created"] if entry["name"] == "Shows"]), 1)
            self.assertEqual(sample.read_bytes(), before)
        finally:
            server.shutdown()
            server.server_close()
            restore()

    def test_episode_relation_mismatch_fails(self):
        movies, shows, music = scanned_catalog()
        shows[-1]["IndexNumber"] = 99
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertNotEqual(result.returncode, 0)
        finally:
            server.shutdown()
            server.server_close()
            restore()


def probe_tags(target):
    output = subprocess.run(
        ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", str(target)],
        capture_output=True, text=True, check=True,
    ).stdout
    result = json.loads(output)["format"]
    return result.get("duration"), {key.lower(): value for key, value in result.get("tags", {}).items()}


class SetupMusicTest(unittest.TestCase):
    def test_music_library_scans_tracer_album(self):
        movies, shows, music = scanned_catalog()
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertEqual(result.returncode, 0, result.stderr)

            created = [entry for entry in server.state["created"] if entry["name"] == "Music"]
            self.assertEqual(len(created), 1)
            self.assertEqual(created[0]["collectionType"], "music")
            options = created[0]["body"]["LibraryOptions"]
            self.assertEqual(options["PathInfos"], [{"Path": "/media-music"}])
            self.assertTrue(options.get("EnableInternetProviders"))
            audio_options = next((t for t in options.get("TypeOptions", []) if t["Type"] == "Audio"), None)
            self.assertFalse(audio_options and audio_options["MetadataFetchers"] == [])

            template = CATALOG / "templates" / "silent.flac"
            self.assertTrue(template.exists() and template.stat().st_size > 0)
            duration, tags = probe_tags(template)
            self.assertAlmostEqual(float(duration), 20.0, delta=0.5)

            album_key = INVENTORY["tracks"][0]["albumKey"]
            album_tracks = [t for t in INVENTORY["tracks"] if t["albumKey"] == album_key]
            artist_id = album_tracks[0]["artistKey"].split(":", 1)[1]
            album_id = album_key.split(":", 1)[1]
            artist_dir = CATALOG / "music" / artist_id
            artist_nfo = ElementTree.parse(artist_dir / "artist.nfo").getroot()
            self.assertEqual(artist_nfo.tag, "artist")
            self.assertEqual(artist_nfo.findtext("name"), album_tracks[0]["artist"])
            self.assertEqual(
                {unique.get("type"): unique.text for unique in artist_nfo.findall("uniqueid")},
                {kind.lower(): value for kind, value in album_tracks[0].get("artistProviderIds", {}).items()},
            )
            album_dir = artist_dir / album_id
            for track in album_tracks:
                stem = f"{track['track']:02d}_{manifest_id(track)}"
                target = album_dir / f"{stem}.flac"
                self.assertTrue(target.exists() and target.stat().st_size > 0, track["key"])
                duration, tags = probe_tags(target)
                self.assertAlmostEqual(float(duration), 20.0, delta=0.5)
                self.assertEqual(tags["title"], track["title"])
                self.assertEqual(tags["artist"], track["artist"])
                self.assertEqual(tags["album"], track["album"])
                self.assertEqual(tags["track"], str(track["track"]))
                self.assertEqual(
                    tags.get("musicbrainz_albumartistid"),
                    (track.get("artistProviderIds") or {}).get("MusicBrainzArtist"),
                )
                album_ids = track.get("albumProviderIds") or {}
                for tag, name in (("musicbrainz_albumid", "MusicBrainzAlbum"), ("musicbrainz_releasegroupid", "MusicBrainzReleaseGroup")):
                    if album_ids.get(name):
                        self.assertEqual(tags.get(tag), album_ids[name])
            music_dir = CATALOG / "music"
            scanned_files = {
                path.relative_to(music_dir).as_posix()
                for path in music_dir.rglob("*.flac")
            }
            self.assertEqual(
                scanned_files,
                {
                    f"{track['artistKey'].split(':', 1)[1]}/{track['albumKey'].split(':', 1)[1]}/{track['track']:02d}_{manifest_id(track)}.flac"
                    for track in INVENTORY["tracks"]
                },
            )
            before = (album_dir / f"{album_tracks[0]['track']:02d}_{manifest_id(album_tracks[0])}.flac").read_bytes()

            credentials = json.loads(CREDENTIALS.read_text())
            self.assertEqual(
                sorted(item["name"] for item in credentials["items"]),
                [f"SyncPlay Clip {number}" for number in range(1, 4)],
            )

            rerun = run_setup(server.server_address[1])
            self.assertEqual(rerun.returncode, 0, rerun.stderr)
            self.assertEqual(len([entry for entry in server.state["created"] if entry["name"] == "Music"]), 1)
            self.assertEqual(
                (album_dir / f"{album_tracks[0]['track']:02d}_{manifest_id(album_tracks[0])}.flac").read_bytes(), before,
            )
        finally:
            server.shutdown()
            server.server_close()
            restore()

    def test_extra_local_items_allowed(self):
        movies, shows, music = scanned_catalog()
        music.append({
            "Id": "local-extra", "Type": "Audio", "Name": "Local Extra",
            "Path": "/media-music/local-artist/local-album/01_local-extra.flac",
            "ProviderIds": {}, "IndexNumber": 1, "RunTimeTicks": 200000000,
        })
        music.append({
            "Id": "local-extra-2", "Type": "Audio", "Name": "Unmatched Name",
            "Path": "/media-music/local-artist/local-album/random name.flac",
            "ProviderIds": {}, "IndexNumber": 2, "RunTimeTicks": 200000000,
        })
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertEqual(result.returncode, 0, result.stderr)
        finally:
            server.shutdown()
            server.server_close()
            restore()

    def test_manifest_edit_retags_only_that_file(self):
        movies, shows, music = scanned_catalog()
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        stray = CATALOG / "music" / "stray-local-file.txt"
        stray.write_text("not setup's file")
        try:
            changed = dict(INVENTORY["tracks"][1], title="Retagged Manifest Title")
            untouched_id = manifest_id(INVENTORY["tracks"][0])
            untouched = CATALOG / "music" / INVENTORY["tracks"][0]["artistKey"].split(":", 1)[1] / INVENTORY["tracks"][0]["albumKey"].split(":", 1)[1] / f"{INVENTORY['tracks'][0]['track']:02d}_{untouched_id}.flac"
            untouched_bytes = untouched.read_bytes()
            edited = dict(INVENTORY)
            edited["tracks"] = [changed if t["key"] == changed["key"] else t for t in INVENTORY["tracks"]]
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as copy:
                json.dump(edited, copy)
                copy_path = copy.name
            try:
                result = run_setup(
                    server.server_address[1],
                    extra_env={"SYNCPLAY_INVENTORY_PATH": copy_path},
                )
            finally:
                Path(copy_path).unlink()
            self.assertEqual(result.returncode, 0, result.stderr)

            changed_dir = (
                CATALOG / "music" / changed["artistKey"].split(":", 1)[1]
                / changed["albumKey"].split(":", 1)[1]
            )
            _, tags = probe_tags(changed_dir / f"{changed['track']:02d}_{manifest_id(changed)}.flac")
            self.assertEqual(tags["title"], "Retagged Manifest Title")
            self.assertEqual(untouched.read_bytes(), untouched_bytes)
            self.assertEqual(stray.read_text(), "not setup's file")
            self.assertEqual(list((CATALOG / "music").rglob("*.tmp")), [])
        finally:
            stray.unlink(missing_ok=True)
            server.shutdown()
            server.server_close()
            restore()

    def test_duplicate_scanned_keys_fail(self):
        movies, shows, music = scanned_catalog()
        music.append(dict(music[0], Id="duplicate-of-first"))
        server = fake_server(
            [FIXTURES_LIBRARY],
            {None: list(CLIPS), FIXTURES_LIBRARY["Id"]: list(CLIPS)},
            {"/media-movies": movies, "/media-shows": shows, "/media-music": music},
        )
        restore = keep_credentials(CREDENTIALS.read_bytes() if CREDENTIALS.exists() else None)
        try:
            result = run_setup(server.server_address[1])
            self.assertNotEqual(result.returncode, 0)
        finally:
            server.shutdown()
            server.server_close()
            restore()


if __name__ == "__main__":
    unittest.main()
