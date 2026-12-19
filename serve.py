#!/usr/bin/env python3
"""靜態網站伺服器：和 python3 -m http.server 相同，但加上 Cache-Control: no-cache，
讓瀏覽器與 Cloudflare 每次都用 Last-Modified 重新驗證，更新後不會拿到舊的 JS。

用法：python3 serve.py [--bind 127.0.0.1] [--port 8005] [--directory public]
"""
import argparse
import functools
import http.server


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bind", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8005)
    ap.add_argument("--directory", default="public")
    a = ap.parse_args()
    handler = functools.partial(NoCacheHandler, directory=a.directory)
    http.server.ThreadingHTTPServer((a.bind, a.port), handler).serve_forever()


if __name__ == "__main__":
    main()
