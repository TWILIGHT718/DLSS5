"""Local viewer and atomic three-image archives."""
from datetime import datetime
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from threading import Thread
from urllib.parse import urlsplit, unquote
import uuid
import webbrowser
from browser_gpu import browser_path, options

ROOT = Path(__file__).resolve().parent
SAVED = ROOT / "对比结果"
EXPERIMENT = ROOT / "实验结果/version1"
GALLERY = ROOT / "图库缓存/version1"
IMAGES = ("original", "baseline", "optimized")
ASSETS = {"index.html", "app.js", "style.css", "native-image.js", "whole-frame.js"}
PREFIXES = ("OpenDLSS-NR/ports/browser-webgpu/src/", "OpenDLSS-NR/ports/browser-webgpu/shaders/", "weights/")


def archives():
    for path in sorted(SAVED.glob("20*/metrics.json"), reverse=True):
        if path.parent.is_symlink():
            continue
        try:
            yield path.parent.name, path.parent, json.loads(path.read_text("utf8"))
        except (OSError, ValueError):
            continue
    for path in sorted(EXPERIMENT.glob("4k-*/metrics.json")):
        result = json.loads(path.read_text("utf8"))
        yield path.parent.name, path.parent, dict(name=result["file"], mode="native", mask=7,
            width=result["width"], height=result["height"], count=result["tiles"],
            metrics=[result["metrics"][m] for m in ("Baseline","ABC")])


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wgsl": "text/plain"}

    def reply(self, item):
        data = json.dumps(item, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def local(self):
        return self.headers.get("Host") == "127.0.0.1:" + str(self.server.server_port)

    def do_GET(self):
        if not self.local():
            return self.send_error(403)
        name = unquote(urlsplit(self.path).path).removeprefix("/") or "index.html"
        if name == "history":
            return self.reply([dict(meta, id=key) for key, _, meta in archives()])
        cache = re.fullmatch(r"gallery/([a-z0-9-]+)/(metrics\.json|original\.png|baseline\.png|optimized\.png)", name)
        if cache:
            stem, filename = cache.groups()
            folder = GALLERY / stem
            if not folder.is_dir() or folder.is_symlink() or (folder / filename).is_symlink():
                return self.send_error(404)
            if filename == "metrics.json":
                try:
                    item = json.loads((folder / filename).read_text("utf8"))
                    source = ROOT / "pics" / (stem + ".jpg")
                    if (item["name"] != source.name or item["gallery"] != source.name
                            or item["mode"] != "native" or item["mask"] != 7 or item["count"] != 28
                            or (item["width"], item["height"]) != (3840, 2160)
                            or len(item["metrics"]) != 2 or not all(isinstance(m, dict) for m in item["metrics"])
                            or item["sourceSHA256"] != sha256(source.read_bytes()).hexdigest()
                            or not all((folder / (k+".png")).is_file() for k in IMAGES)):
                        return self.send_error(404)
                except (OSError, ValueError, KeyError, TypeError):
                    return self.send_error(404)
                return self.reply(item)
            self.path = "/图库缓存/version1/" + stem + "/" + filename
            return super().do_GET()
        if name.startswith("saved/"):
            for key, folder, _ in archives():
                if name in {f"saved/{key}/{k}.png" for k in IMAGES}:
                    path = folder / name.split("/")[-1]
                    self.send_response(200)
                    self.send_header("Content-Type", "image/png")
                    self.send_header("Content-Length", str(path.stat().st_size))
                    self.end_headers()
                    with path.open("rb") as source:
                        shutil.copyfileobj(source, self.wfile)
                    return
            return self.send_error(404)
        if not (name in ASSETS or name.startswith(PREFIXES)
                or re.fullmatch(r"adaptive/[\w-]+\.js|pics/[\w-]+\.(jpg|png)", name)):
            return self.send_error(404)
        if ".." in name or "\\" in name or ":" in name or not (ROOT / name).is_file():
            return self.send_error(404)
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)

    def do_POST(self):
        if not self.local() or self.headers.get("Origin") != "http://" + self.headers["Host"]:
            return self.send_error(403)
        if self.path != "/save" or self.headers.get("Content-Type") != "application/octet-stream":
            return self.send_error(400)
        remaining = int(self.headers.get("Content-Length", "0"))
        if not 0 < remaining <= 512 * 1024**2:
            return self.send_error(413)

        def take(n):
            nonlocal remaining
            if not 0 < n <= remaining:
                raise ValueError("length")
            raw = self.rfile.read(n)
            if len(raw) != n:
                raise ValueError("incomplete upload")
            remaining -= n
            return raw

        key = datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
        try:
            SAVED.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(dir=SAVED) as temp:
                folder = Path(temp) / key
                folder.mkdir()
                length = int.from_bytes(take(4), "big")
                if length > 16384:
                    raise ValueError("metadata")
                meta = json.loads(take(length))
                sizes = meta.pop("sizes")
                for i, label in enumerate(IMAGES):
                    data = take(sizes[i])
                    if (not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data)<32
                        or struct.unpack(">II",data[16:24]) != (meta["width"],meta["height"])):
                        raise ValueError("image")
                    (folder / (label+".png")).write_bytes(data)
                if remaining:
                    raise ValueError("trailing bytes")
                (folder / "metrics.json").write_text(json.dumps(meta,ensure_ascii=False,indent=2,allow_nan=False),"utf8")
                folder.rename(SAVED / key)
        except (KeyError, TypeError, ValueError, IndexError, AttributeError):
            return self.send_error(400)
        except OSError:
            return self.send_error(500)
        self.reply(dict(meta,id=key))

    def log_message(self, fmt, *args):
        if args[1:2] not in (("200",), ("304",)):
            super().log_message(fmt,*args)


if __name__ == "__main__":
    test = "--test" in sys.argv
    with ThreadingHTTPServer(("127.0.0.1",8769 if test else 0),partial(Handler,directory=str(ROOT))) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(url,flush=True)
        browser = browser_path()
        if test or not browser:
            if not test:
                webbrowser.open(url)
            server.serve_forever()
        else:
            Thread(target=server.serve_forever,daemon=True).start()
            with tempfile.TemporaryDirectory(prefix="NR-view-",ignore_cleanup_errors=True) as profile:
                subprocess.run([browser,*options(),"--no-first-run","--no-default-browser-check",
                                "--user-data-dir="+profile,"--app="+url,"--start-maximized"])
            server.shutdown()
