#!/usr/bin/env python3
"""Serve the IMU dashboard and relay the XIAO's serial stream to it.

Usage: python3 serve.py [--port 8000] [--serial /dev/cu.usbmodemXXXX]

Needs only the Python standard library (macOS or Linux).
"""
import argparse
import glob
import json
import os
import queue
import select
import termios
import threading
import time
import tty
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).with_name("index.html")
PORT_PATTERNS = ("/dev/cu.usbmodem*", "/dev/ttyACM*")
SILENCE_LIMIT = 3.0  # seconds without a valid line before reopening the port


def parse_line(raw):
    """Return the comma-separated fields of a valid line, or None."""
    try:
        line = raw.decode("ascii").strip()
        if not line.startswith("$"):
            return None
        body, checksum = line[1:].split("*")
        expected = int(checksum, 16)
    except ValueError:
        return None
    actual = 0
    for byte in body.encode():
        actual ^= byte
    return body.split(",") if actual == expected else None


def to_message(fields):
    """Convert fields to the JSON-ready message sent to the browser."""
    try:
        if fields[0] == "IMU" and len(fields) == 9:
            seq, ms, *values = map(int, fields[1:])
            # mm/s^2 -> m/s^2 and millidegrees/s -> degrees/s
            return {"type": "sample", "seq": seq, "ms": ms,
                    "accel": [v / 1000 for v in values[:3]],
                    "gyro": [v / 1000 for v in values[3:]]}
        if fields[0] == "ERR" and len(fields) == 3:
            return {"type": "status", "state": "sensor_error",
                    "detail": f"{fields[1]} failed (code {fields[2]})"}
    except ValueError:
        pass
    return None


class Hub:
    """Fans messages out to every connected browser."""

    def __init__(self):
        self.lock = threading.Lock()
        self.clients = set()
        self.status = {"type": "status", "state": "searching", "detail": ""}

    def subscribe(self):
        client = queue.Queue(maxsize=500)
        with self.lock:
            client.put_nowait(self.status)
            self.clients.add(client)
        return client

    def unsubscribe(self, client):
        with self.lock:
            self.clients.discard(client)

    def publish(self, message):
        with self.lock:
            if message["type"] == "status":
                if message == self.status:
                    return
                self.status = message
            for client in self.clients:
                try:
                    client.put_nowait(message)
                except queue.Full:
                    pass  # a stalled browser must not hold up the others

    def set_status(self, state, detail=""):
        self.publish({"type": "status", "state": state, "detail": detail})


def open_serial(path):
    fd = os.open(path, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    try:
        tty.setraw(fd)
        attrs = termios.tcgetattr(fd)
        attrs[2] |= termios.CLOCAL | termios.CREAD
        attrs[4] = attrs[5] = termios.B115200
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        termios.tcflush(fd, termios.TCIFLUSH)
    except Exception:
        os.close(fd)
        raise
    return fd


def relay(path, hub):
    """Relay one port until it disconnects or stops sending valid lines."""
    fd = open_serial(path)
    try:
        pending = b""
        last_valid = time.monotonic()
        while time.monotonic() - last_valid < SILENCE_LIMIT:
            if not select.select([fd], [], [], 0.5)[0]:
                continue
            chunk = os.read(fd, 4096)
            if not chunk:
                return
            *lines, pending = (pending + chunk).split(b"\n")
            pending = pending[-256:]
            for raw in lines:
                fields = parse_line(raw)
                message = to_message(fields) if fields else None
                if message is None:
                    continue
                last_valid = time.monotonic()
                if message["type"] == "sample":
                    hub.set_status("connected", path)
                hub.publish(message)
    finally:
        os.close(fd)


def serial_loop(fixed_path, hub):
    while True:
        paths = [fixed_path] if fixed_path else sorted(
            p for pattern in PORT_PATTERNS for p in glob.glob(pattern))
        for path in paths:
            try:
                relay(path, hub)
            except (OSError, termios.error):
                pass  # unplugged or busy; retry below
            hub.set_status("searching")
        time.sleep(1)


def make_handler(hub):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/":
                self.send_page()
            elif self.path == "/stream":
                self.send_stream()
            else:
                self.send_error(404)

        def send_page(self):
            body = PAGE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def send_stream(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            client = hub.subscribe()
            try:
                while True:
                    try:
                        data = json.dumps(client.get(timeout=5))
                        self.wfile.write(f"data: {data}\n\n".encode())
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
            except OSError:
                pass  # browser closed the page
            finally:
                hub.unsubscribe(client)

        def log_message(self, *args):
            pass

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8000, help="web port")
    parser.add_argument("--serial", help="serial device (default: auto-detect)")
    args = parser.parse_args()

    hub = Hub()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(hub))
    server.daemon_threads = True
    threading.Thread(target=serial_loop, args=(args.serial, hub), daemon=True).start()
    print(f"IMU dashboard: http://localhost:{args.port}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
