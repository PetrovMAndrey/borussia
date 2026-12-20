#!/usr/bin/env python3
"""Serve static files on localhost and open the game in the default browser."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

folder = Path(__file__).resolve().parent
handler = partial(SimpleHTTPRequestHandler, directory=str(folder))
try:
    server = ThreadingHTTPServer(('127.0.0.1', 8766), handler)
except OSError:
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)

with server:
    url = f'http://127.0.0.1:{server.server_port}/'
    print(f'Боруссия — {url}\nЗакройте окно терминала для остановки раздачи файлов.', flush=True)
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
