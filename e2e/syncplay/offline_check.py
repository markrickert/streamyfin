#!/usr/bin/env python3
"""Verify a fresh catalog in a disposable Jellyfin with provider egress blocked."""

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parent


class Relay(BaseHTTPRequestHandler):
    def forward(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        command = [
            "docker", "exec", "-i", self.server.container, "curl", "-sS",
            "-X", self.command,
            "-H", "Authorization: " + self.headers.get("Authorization", ""),
            "-H", "X-Emby-Token: " + self.headers.get("X-Emby-Token", ""),
            "-H", "Content-Type: application/json",
        ]
        if self.command == "POST":
            command.extend(("--data-binary", "@-"))
        command.extend(("-w", "\n__STATUS__:%{http_code}", "http://127.0.0.1:8096" + self.path))
        result = subprocess.run(command, input=body, capture_output=True, check=True)
        response, status = result.stdout.rsplit(b"\n__STATUS__:", 1)
        self.send_response(int(status))
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)

    do_GET = forward
    do_POST = forward

    def log_message(self, *args):
        pass


def main():
    with tempfile.TemporaryDirectory(prefix="streamyfin-offline-") as temporary:
        folder = Path(temporary).resolve()
        container = f"streamyfin-offline-{os.getpid()}"
        compose = (ROOT / "compose.yml").read_text()
        compose = compose.replace(
            "name: streamyfin-syncplay-e2e\n", f"name: {container}\n", 1,
        )
        compose = compose.replace(
            "container_name: streamyfin-syncplay-e2e-jellyfin",
            f"container_name: {container}\n    networks:\n      - providerless",
        )
        compose += "\nnetworks:\n  providerless:\n    internal: true\n"
        for name in ("setup.py", "inventory.json", "verify_catalog.py"):
            (folder / name).write_bytes((ROOT / name).read_bytes())
        (folder / "compose.yml").write_text(compose)
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        env = dict(os.environ, SYNCPLAY_PORT=str(port))
        command = ["docker", "compose", "-f", str(folder / "compose.yml")]
        subprocess.run(command + ["up", "-d"], env=env, check=True, capture_output=True)
        try:
            for _ in range(90):
                health = subprocess.run(
                    ["docker", "exec", container, "curl", "-fsS", "http://127.0.0.1:8096/health"],
                    capture_output=True,
                )
                if health.returncode == 0 and health.stdout == b"Healthy":
                    break
                time.sleep(2)
            else:
                raise RuntimeError("Offline Jellyfin failed its health check")
            server = ThreadingHTTPServer(("127.0.0.1", port), Relay)
            server.container = container
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                setup_result = subprocess.run(
                    [sys.executable, str(folder / "setup.py")],
                    env=env, capture_output=True, text=True,
                )
                if setup_result.returncode:
                    raise RuntimeError("Offline setup failed: " + setup_result.stderr)
                result = subprocess.run(
                    [sys.executable, str(folder / "verify_catalog.py"), "--rerun"],
                    env=env, capture_output=True, text=True,
                )
                if result.returncode:
                    raise RuntimeError("Offline catalog verification failed: " + result.stderr)
                report = json.loads(result.stdout)
                print(json.dumps({
                    "offlineCatalog": {name: report[name]["scanned"] for name in (
                        "movies", "shows", "episodes", "tracks", "artists", "albums"
                    )},
                    "rerun": report["rerun"],
                    "missingArtwork": {
                        name: len(entry["missingArtwork"])
                        for name, entry in report.items() if isinstance(entry, dict)
                    },
                    "missingDescriptions": {
                        name: len(entry["missingDescriptions"])
                        for name, entry in report.items() if isinstance(entry, dict)
                    },
                }, indent=2))
            finally:
                server.shutdown()
                server.server_close()
        finally:
            subprocess.run(command + ["down"], env=env, check=True, capture_output=True)


if __name__ == "__main__":
    main()
