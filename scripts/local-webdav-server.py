#!/usr/bin/env python3
"""Lightweight zero-dependency local LAN WebDAV + NoteForge ink sync server.

Listens on 0.0.0.0:8765 by default and stores synced data under d:/notebook/.sync-data.
Supports: OPTIONS, HEAD, GET, PUT, MKCOL, DELETE, PROPFIND
Special index endpoint: GET /noteforge/ink/_index.json -> {"files": [{"name": ..., "mtimeMs": ...}]}
"""

import json
import os
import posixpath
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

HOST = os.environ.get("NOTEFORGE_SYNC_HOST", "0.0.0.0")
PORT = int(os.environ.get("NOTEFORGE_SYNC_PORT", "8765"))
ROOT_DIR = Path(
    os.environ.get("NOTEFORGE_SYNC_DIR", str(Path(__file__).resolve().parent.parent / ".sync-data"))
).resolve()


def resolve_safe(url_path: str) -> Path:
    decoded = unquote(urlparse(url_path).path)
    norm = posixpath.normpath("/" + decoded).lstrip("/")
    target = (ROOT_DIR / norm).resolve()
    if target != ROOT_DIR and ROOT_DIR not in target.parents:
        raise PermissionError("path escapes sync root")
    return target


class WebDavHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[sync] {self.address_string()} - {fmt % args}", flush=True)

    def _send_bytes(self, status: int, data: bytes, content_type: str = "application/octet-stream") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("DAV", "1")
        self.end_headers()
        if data and self.command != "HEAD":
            self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        self.send_response(200)
        self.send_header("Allow", "OPTIONS, HEAD, GET, PUT, MKCOL, DELETE, PROPFIND")
        self.send_header("DAV", "1")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_MKCOL(self) -> None:
        try:
            target = resolve_safe(self.path)
            target.mkdir(parents=True, exist_ok=True)
            self._send_bytes(201, b"")
        except PermissionError:
            self._send_bytes(403, b"forbidden", "text/plain")
        except Exception as exc:
            self._send_bytes(500, str(exc).encode("utf-8"), "text/plain")

    def do_HEAD(self) -> None:
        try:
            target = resolve_safe(self.path)
            if not target.exists():
                self._send_bytes(404, b"")
                return
            self.send_response(200)
            if target.is_file():
                self.send_header("Content-Length", str(target.stat().st_size))
            else:
                self.send_header("Content-Length", "0")
            self.send_header("DAV", "1")
            self.end_headers()
        except PermissionError:
            self._send_bytes(403, b"")

    def do_GET(self) -> None:
        parsed = unquote(urlparse(self.path).path).rstrip("/")
        if parsed == "/health":
            self._send_bytes(
                200,
                json.dumps({"ok": True, "root": str(ROOT_DIR)}).encode("utf-8"),
                "application/json; charset=utf-8",
            )
            return
        if parsed == "/noteforge/ink/_index.json":
            ink_dir = ROOT_DIR / "noteforge" / "ink"
            ink_dir.mkdir(parents=True, exist_ok=True)
            files = []
            for entry in sorted(ink_dir.iterdir()):
                if entry.is_file() and entry.suffix.lower() == ".json" and entry.name != "_index.json":
                    st = entry.stat()
                    files.append(
                        {
                            "name": entry.name,
                            "size": st.st_size,
                            "mtimeMs": int(st.st_mtime * 1000),
                        }
                    )
            body = json.dumps({"files": files}, ensure_ascii=False).encode("utf-8")
            self._send_bytes(200, body, "application/json; charset=utf-8")
            return
        try:
            target = resolve_safe(self.path)
            if not target.is_file():
                self._send_bytes(404, b"not found", "text/plain")
                return
            ctype = "application/json; charset=utf-8" if target.suffix.lower() == ".json" else "application/octet-stream"
            data = target.read_bytes()
            self._send_bytes(200, data, ctype)
        except PermissionError:
            self._send_bytes(403, b"forbidden", "text/plain")

    def do_PUT(self) -> None:
        try:
            target = resolve_safe(self.path)
            target.parent.mkdir(parents=True, exist_ok=True)
            length = int(self.headers.get("Content-Length", "0"))
            existed = target.exists()
            with target.open("wb") as out:
                remaining = length
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)
            self._send_bytes(204 if existed else 201, b"")
        except PermissionError:
            self._send_bytes(403, b"forbidden", "text/plain")
        except Exception as exc:
            self._send_bytes(500, str(exc).encode("utf-8"), "text/plain")

    def do_DELETE(self) -> None:
        try:
            target = resolve_safe(self.path)
            if target.is_file():
                target.unlink()
                self._send_bytes(204, b"")
            else:
                self._send_bytes(404, b"")
        except PermissionError:
            self._send_bytes(403, b"")

    def do_PROPFIND(self) -> None:
        try:
            target = resolve_safe(self.path)
            if not target.exists():
                self._send_bytes(404, b"")
                return
            entries = [target]
            if target.is_dir() and self.headers.get("Depth", "1") != "0":
                entries.extend(sorted(target.iterdir()))
            items_xml = []
            for p in entries:
                rel = "/" + p.relative_to(ROOT_DIR).as_posix()
                if p.is_dir() and not rel.endswith("/"):
                    rel += "/"
                rtype = "<D:collection/>" if p.is_dir() else ""
                size = 0 if p.is_dir() else p.stat().st_size
                items_xml.append(
                    f"<D:response><D:href>{rel}</D:href><D:propstat><D:prop>"
                    f"<D:resourcetype>{rtype}</D:resourcetype>"
                    f"<D:getcontentlength>{size}</D:getcontentlength>"
                    f"</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>"
                )
            xml = (
                '<?xml version="1.0" encoding="utf-8"?>'
                '<D:multistatus xmlns:D="DAV:">'
                + "".join(items_xml)
                + "</D:multistatus>"
            ).encode("utf-8")
            self._send_bytes(207, xml, "application/xml; charset=utf-8")
        except PermissionError:
            self._send_bytes(403, b"")


def main() -> None:
    ROOT_DIR.mkdir(parents=True, exist_ok=True)
    (ROOT_DIR / "noteforge" / "library").mkdir(parents=True, exist_ok=True)
    (ROOT_DIR / "noteforge" / "ink").mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((HOST, PORT), WebDavHandler)
    print(f"NoteForge LAN WebDAV sync server listening on http://{HOST}:{PORT}", flush=True)
    print(f"Sync root: {ROOT_DIR}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping sync server...", flush=True)
        server.server_close()


if __name__ == "__main__":
    sys.exit(main() or 0)
