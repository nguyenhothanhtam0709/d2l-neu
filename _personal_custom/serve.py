"""Serve a rendered Quarto book with private, file-backed annotations."""

import argparse
import json
import os
import tempfile
import threading
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
PREFIX = "/_personal-highlight/"
COLORS = {"yellow", "green", "blue", "purple", "pink"}
INCLUDE = (
    '<link rel="stylesheet" href="' + PREFIX + 'highlight.css">'
    '<script defer src="' + PREFIX + 'highlight.js"></script>'
).encode()


class Store:
    def __init__(self, path):
        # Accept the old --data file argument and migrate it to a sibling directory.
        path = path.resolve()
        self.path = path.with_suffix("") if path.suffix == ".json" else path
        self.lock = threading.Lock()
        legacy = path if path.suffix == ".json" else path.with_name(path.name + ".json")
        self.migrate(legacy)

    def page_path(self, page):
        parts = page[1:].split("/")
        if (not page.startswith("/") or len(page) > 2048
                or any(part in {"", ".", ".."} or "\\" in part or "\x00" in part for part in parts)):
            raise ValueError("Invalid page")
        path = self.path.joinpath(*parts[:-1], parts[-1] + ".json")
        if not path.resolve().is_relative_to(self.path):
            raise ValueError("Invalid page")
        return path

    @staticmethod
    def read(path):
        if not path.exists():
            return []
        items = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(items, list):
            raise ValueError("Invalid annotation file")
        return items

    @staticmethod
    def write(path, items):
        if not items:
            path.unlink(missing_ok=True)
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as stream:
            temporary = Path(stream.name)
            try:
                json.dump(items, stream, ensure_ascii=False, indent=2)
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)

    def migrate(self, legacy):
        if not legacy.exists():
            return
        pages = {}
        for item in self.read(legacy):
            path = self.page_path(item["page"])
            if path not in pages:
                pages[path] = self.read(path)
            existing = next((entry for entry in pages[path] if entry["id"] == item["id"]), None)
            if existing is not None and existing != item:
                raise ValueError(f"Conflicting annotation during migration: {item['id']}")
            if existing is None:
                pages[path].append(item)
        for path, items in pages.items():
            self.write(path, items)
        if any(self.read(path) != items for path, items in pages.items()):
            raise OSError("Annotation migration verification failed")
        legacy.unlink()

    def list(self, page):
        with self.lock:
            return self.read(self.page_path(page))

    def change(self, page, item, identifier):
        with self.lock:
            path = self.page_path(page)
            items = self.read(path)
            previous = next((entry for entry in items if entry["id"] == identifier), None)
            if identifier and previous is None:
                raise KeyError(identifier)
            if previous:
                items.remove(previous)
            if item is not None:
                item = {**item, "id": identifier or str(uuid.uuid4()), "page": page}
                items.append(item)
            self.write(path, items)
            return item


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, directory, store, **kwargs):
        self.store = store
        super().__init__(*args, directory=str(directory), **kwargs)

    def respond(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json_response(self, status, value):
        self.respond(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def page(self):
        page = parse_qs(urlsplit(self.path).query).get("page", [""])[0]
        if not page.startswith("/") or len(page) > 2048:
            raise ValueError("Invalid page")
        return page

    def do_GET(self):
        self.serve_request()

    def do_HEAD(self):
        self.serve_request()

    def serve_request(self):
        path = urlsplit(self.path).path
        if path == PREFIX + "api":
            try:
                self.json_response(200, self.store.list(self.page()))
            except ValueError as error:
                self.json_response(400, {"error": str(error)})
            except (OSError, TypeError):
                self.json_response(500, {"error": "Cannot read highlights"})
            return

        assets = {"highlight.js": "text/javascript", "highlight.css": "text/css"}
        if path.startswith(PREFIX):
            name = path.removeprefix(PREFIX)
            if name in assets:
                self.respond(200, (HERE / name).read_bytes(), assets[name] + "; charset=utf-8")
            else:
                self.send_error(404)
            return

        file = Path(self.translate_path(self.path))
        if not file.resolve().is_relative_to(Path(self.directory).resolve()):
            self.send_error(404)
            return
        if file.is_dir() and path.endswith("/"):
            file = file / "index.html"
            if not file.resolve().is_relative_to(Path(self.directory).resolve()):
                self.send_error(404)
                return
        if file.is_file() and file.suffix.lower() == ".html":
            body = file.read_bytes()
            if b"</head>" in body:
                body = body.replace(b"</head>", INCLUDE + b"</head>", 1)
            self.respond(200, body, "text/html; charset=utf-8")
            return
        super().do_HEAD() if self.command == "HEAD" else super().do_GET()

    def do_POST(self):
        self.mutate()

    def do_DELETE(self):
        self.mutate()

    def mutate(self):
        if urlsplit(self.path).path != PREFIX + "api":
            self.send_error(404)
            return
        try:
            # Browsers cannot send cross-origin JSON without an allowed preflight.
            if self.headers.get("Sec-Fetch-Site") == "cross-site":
                raise ValueError("Cross-site request")
            if self.headers.get_content_type() != "application/json":
                raise ValueError("Expected JSON")
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 128_000:
                raise ValueError("Invalid request size")
            value = json.loads(self.rfile.read(size))
            if not isinstance(value, dict):
                raise ValueError("Expected an object")
            identifier = value.get("id")
            if identifier is not None and not isinstance(identifier, str):
                raise ValueError("Invalid highlight ID")
            if self.command == "DELETE":
                if not identifier:
                    raise ValueError("Missing highlight ID")
                item = None
            else:
                limits = {"quote": 20000, "prefix": 80, "suffix": 80, "note": 10000}
                item = {key: value.get(key) for key in (*limits, "start", "color")}
                if "anchor" in value:
                    if value["anchor"] != "math":
                        raise ValueError("Invalid anchor type")
                    item["anchor"] = "math"
                if any(not isinstance(item[key], str) or len(item[key]) > limit for key, limit in limits.items()):
                    raise ValueError("Invalid highlight text")
                if (not item["quote"].strip() or type(item["start"]) is not int
                        or item["start"] < 0 or item["color"] not in COLORS):
                    raise ValueError("Invalid highlight")
            result = self.store.change(self.page(), item, identifier)
            self.json_response(200, result)
        except (ValueError, TypeError) as error:
            self.json_response(400, {"error": str(error)})
        except KeyError:
            self.json_response(404, {"error": "Highlight no longer exists"})
        except OSError:
            self.json_response(500, {"error": "Cannot save highlights"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--book", type=Path, default=HERE.parent / "_book")
    parser.add_argument("--data", type=Path, default=HERE / "highlights")
    args = parser.parse_args()
    if not (args.book / "index.html").is_file():
        parser.error(f"{args.book}/index.html is missing; run make html first")
    store = Store(args.data.resolve())

    def handler(*handler_args, **kwargs):
        return Handler(*handler_args, directory=args.book.resolve(), store=store, **kwargs)

    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Book with highlights: http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
