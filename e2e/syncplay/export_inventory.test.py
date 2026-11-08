#!/usr/bin/env python3
"""Checks export_inventory.py serializes hosted identities without secrets."""

import io
import json
import unittest
import urllib.parse
import urllib.request
from unittest.mock import patch

import export_inventory

HOSTED = "https://hosted-demo.invalid"
PASSWORD = "hosted-demo-secret-password"
TOKEN = "hosted-demo-secret-token"
MOVIE = {
    "Id": "0003caad2338bd302b50815112c9e6fc",
    "Type": "Movie",
    "Name": "The Broadway Melody",
    "ProductionYear": 1929,
    "ProviderIds": {"Imdb": "tt0019729", "Tmdb": "65203"},
}


class ExportInventoryTest(unittest.TestCase):
    def test_export_serializes_known_movie_without_secrets(self):
        def fake_urlopen(request, timeout=None):
            if urllib.parse.urlsplit(request.full_url).path == "/Users/AuthenticateByName":
                payload = {"AccessToken": TOKEN, "User": {"Id": "user-id"}}
            else:
                payload = {"Items": [MOVIE], "TotalRecordCount": 1}
            return io.BytesIO(json.dumps(payload).encode())

        with patch.object(urllib.request, "urlopen", fake_urlopen):
            exported = export_inventory.export(HOSTED, "maintainer", PASSWORD)

        self.assertEqual(
            exported["movies"],
            [{
                "key": "movie:0003caad2338bd302b50815112c9e6fc",
                "title": "The Broadway Melody",
                "year": 1929,
                "providerIds": {"Imdb": "tt0019729", "Tmdb": "65203"},
            }],
        )
        self.assertEqual(exported["shows"], [])
        self.assertEqual(exported["episodes"], [])
        self.assertEqual(exported["tracks"], [])
        serialized = json.dumps(exported)
        self.assertNotIn(PASSWORD, serialized)
        self.assertNotIn(TOKEN, serialized)


if __name__ == "__main__":
    unittest.main()
