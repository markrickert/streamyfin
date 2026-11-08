#!/usr/bin/env python3
"""Export reviewable catalog identities from a hosted Jellyfin account."""

import json
import os
from pathlib import Path
import urllib.parse
import urllib.request


def export(url, username, password):
    url = url.rstrip("/")
    if urllib.parse.urlsplit(url).scheme != "https":
        raise ValueError("Hosted demo URL must use HTTPS")
    auth_header = 'MediaBrowser Client="Streamyfin inventory export", Device="Maintainer", DeviceId="streamyfin-inventory-export", Version="1.0"'

    def request(path, headers, body=None):
        payload = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            url + path, payload, headers,
            method="POST" if body is not None else "GET",
        )
        with urllib.request.urlopen(req, timeout=30) as response:
            return json.load(response)

    auth = request("/Users/AuthenticateByName", {
        "Authorization": auth_header, "Content-Type": "application/json",
    }, {"Username": username, "Pw": password})
    headers = {"Authorization": auth_header + f', Token="{auth["AccessToken"]}"'}
    user_id = auth["User"]["Id"]
    items = []
    while True:
        query = urllib.parse.urlencode({
            "Recursive": "true",
            "IncludeItemTypes": "Movie,Series,Episode,Audio,MusicAlbum,MusicArtist",
            "Fields": "ProviderIds",
            "StartIndex": len(items),
            "Limit": 200,
        })
        page = request(f"/Users/{user_id}/Items?{query}", headers)
        items.extend(page["Items"])
        if len(items) >= page["TotalRecordCount"]:
            break
        if not page["Items"]:
            raise RuntimeError("Hosted demo returned an incomplete inventory")

    def ids(item, allowed):
        return {name: value for name, value in item.get("ProviderIds", {}).items()
                if name.lower() in allowed and value}

    def key(kind, item_id):
        return f"{kind}:{item_id}"

    series = {item["Id"]: item for item in items if item["Type"] == "Series"}
    albums = {item["Id"]: item for item in items if item["Type"] == "MusicAlbum"}
    artists = {item["Id"]: item for item in items if item["Type"] == "MusicArtist"}
    movies = [
        {"key": key("movie", item["Id"]), "title": item["Name"],
         "year": item.get("ProductionYear"), "providerIds": ids(item, {"tmdb", "imdb"})}
        for item in items if item["Type"] == "Movie"
    ]
    shows = [
        {"key": key("show", item["Id"]), "title": item["Name"],
         "year": item.get("ProductionYear"), "providerIds": ids(item, {"tmdb", "imdb"})}
        for item in items if item["Type"] == "Series"
    ]
    episodes = [
        {"key": key("episode", item["Id"]), "showKey": key("show", item["SeriesId"]),
         "title": item["Name"], "season": item.get("ParentIndexNumber"),
         "episode": item.get("IndexNumber"), "providerIds": ids(item, {"tmdb", "imdb"})}
        for item in items if item["Type"] == "Episode" and item.get("SeriesId") in series
    ]
    tracks = []
    for item in items:
        if item["Type"] != "Audio":
            continue
        album = albums.get(item.get("AlbumId"))
        album_artist = (album or item).get("AlbumArtists") or item.get("AlbumArtists") or []
        artist_id = album_artist[0]["Id"] if album_artist else None
        artist = artists.get(artist_id)
        tracks.append({
            "key": key("track", item["Id"]), "title": item["Name"],
            "track": item.get("IndexNumber"),
            "artistKey": key("artist", artist_id) if artist_id else None,
            "artist": (artist or {}).get("Name") or item.get("AlbumArtist"),
            "artistProviderIds": ids(artist or {}, {"musicbrainzartist"}),
            "albumKey": key("album", item["AlbumId"]) if item.get("AlbumId") else None,
            "album": (album or {}).get("Name") or item.get("Album"),
            "albumProviderIds": ids(album or {}, {"musicbrainzalbum", "musicbrainzreleasegroup"}),
            "providerIds": ids(item, {"musicbrainztrack", "musicbrainzrelease"}),
        })

    exported = {"movies": movies, "shows": shows, "episodes": episodes, "tracks": tracks}
    for kind, entries in exported.items():
        entries.sort(key=lambda entry: entry["key"])
        if len({entry["key"] for entry in entries}) != len(entries):
            raise ValueError(f"Duplicate {kind} keys in hosted inventory")
    if len(movies) + len(shows) + len(episodes) + len(tracks) + len(albums) + len(artists) != len(items):
        raise ValueError("Hosted inventory contains unaccounted-for items")
    return exported


if __name__ == "__main__":
    inventory = export(
        os.environ["HOSTED_DEMO_URL"],
        os.environ["HOSTED_DEMO_USER"],
        os.environ["HOSTED_DEMO_PASSWORD"],
    )
    target = Path(__file__).with_name("inventory.json")
    target.write_text(json.dumps(inventory, ensure_ascii=False, indent=2) + "\n")
    print("Exported " + ", ".join(f"{len(entries)} {kind}" for kind, entries in inventory.items()))
