"""Cameras in, people out: finds the people in every camera, puts them on the floor, merges the cameras, tracks them
and sends them to the light server (server/index.js) over UDP.

  python tracker/run_tracker.py --config tracker/cameras.json
  python tracker/run_tracker.py --demo 8            eight imaginary people with noise, no cameras, to test the chain
"""
from __future__ import annotations
import argparse
import json
import math
import os
import random
import socket
import threading
import time

import numpy as np

from fusion import Camera, Tracker, fuse


class CameraFeed:
    """Reads one camera in a thread and keeps only the latest frame, so a slow detector never builds up a delay."""

    def __init__(self, cam: Camera, source):
        import cv2
        self.cam, self.source, self.cv2 = cam, source, cv2
        self.frame, self.stamp, self.seen = None, 0.0, 0.0
        self.lock = threading.Lock()
        threading.Thread(target=self._run, daemon=True).start()

    def _open(self):
        s = int(self.source) if str(self.source).isdigit() else self.source
        return self.cv2.VideoCapture(s)

    def _run(self):
        cap = self._open()
        while True:
            ok, frame = cap.read()
            if not ok:
                cap.release()
                time.sleep(1.0)
                cap = self._open()
                continue
            with self.lock:
                self.frame, self.stamp = frame, time.time()

    def latest(self):
        with self.lock:
            if self.frame is None or self.stamp == self.seen:
                return None
            self.seen = self.stamp
            return self.frame, self.stamp


def load_camera(c: dict, base: str) -> Camera:
    if "homography" in c:
        H = np.array(c["homography"], dtype=float)
    else:
        with open(os.path.join(base, c["calibration"])) as f:
            H = np.array(json.load(f)["homography"], dtype=float)
    return Camera(c["id"], H, tuple(c["position"][:2]) if c.get("position") else None, c.get("min_conf", 0.35))


def demo_people(n: int, floor):
    rnd = random.Random(7)
    w = [{"x": rnd.uniform(floor["minX"], floor["maxX"]), "y": rnd.uniform(floor["minY"], floor["maxY"]), "tx": 0, "ty": 0, "v": rnd.uniform(0.5, 1.3)} for _ in range(n)]
    for p in w:
        p["tx"], p["ty"] = p["x"], p["y"]

    def step(dt):
        out = []
        for p in w:
            d = math.hypot(p["tx"] - p["x"], p["ty"] - p["y"])
            if d < 0.2:
                p["tx"], p["ty"], p["v"] = rnd.uniform(floor["minX"] + .5, floor["maxX"] - .5), rnd.uniform(floor["minY"] + .5, floor["maxY"] - .5), rnd.uniform(0.5, 1.3)
            else:
                p["x"] += (p["tx"] - p["x"]) / d * p["v"] * dt
                p["y"] += (p["ty"] - p["y"]) / d * p["v"] * dt
            out.append((p["x"] + rnd.gauss(0, 0.08), p["y"] + rnd.gauss(0, 0.08)))   # what a tracker would measure
        return out
    return step


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=os.path.join(os.path.dirname(__file__), "cameras.json"))
    ap.add_argument("--demo", type=int, default=0, help="number of imaginary people instead of cameras")
    ap.add_argument("--host")
    ap.add_argument("--port", type=int)
    ap.add_argument("--seconds", type=float, default=0)
    a = ap.parse_args()
    base = os.path.dirname(os.path.abspath(a.config))
    cfg = {}
    if os.path.exists(a.config):
        with open(a.config) as f:
            cfg = json.load(f)
    venue_path = os.path.join(os.path.dirname(__file__), "..", "config", "venue.json")
    with open(venue_path) as f:
        venue = json.load(f)
    send = cfg.get("send", {})
    host, port, fps = a.host or send.get("host", "127.0.0.1"), a.port or send.get("port", venue["input"]["udpPort"]), send.get("fps", 25)
    fz = cfg.get("fusion", {})
    tracker = Tracker(gate=fz.get("gate", 1.2), confirm_hits=fz.get("confirm_hits", 3), max_age=fz.get("max_age", 1.0))
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)

    feeds, detector, meas = [], None, {}
    if not a.demo:
        from detect import PersonDetector
        d = cfg.get("detector", {})
        detector = PersonDetector(d.get("model", "yolov8n.pt"), d.get("imgsz", 640), d.get("conf", 0.3), d.get("device"))
        for c in cfg["cameras"]:
            feeds.append(CameraFeed(load_camera(c, base), c["source"]))
        print(f"{len(feeds)} cameras, sending to {host}:{port}")
    else:
        step = demo_people(a.demo, venue["floor"])
        print(f"demo with {a.demo} imaginary people, sending to {host}:{port}")

    merge = fz.get("merge_dist", 0.9)
    last, t0 = time.time(), time.time()
    next_status = 0.0
    while True:
        now = time.time()
        if a.demo:
            dets = step(now - last)
        else:
            for f in feeds:                                    # detect on whatever camera has a new frame
                got = f.latest()
                if got:
                    frame, stamp = got
                    meas[f.cam.id] = (stamp, [(x, y, w, f.cam.id) for x, y, w in f.cam.foot_points(detector(frame))])
            fresh = [m for s, ms in meas.values() if now - s < 0.5 for m in ms]
            dets = fuse(fresh, merge)
        people = tracker.update(dets, now - last)
        last = now
        sock.sendto(json.dumps({"people": people}).encode(), (host, port))
        if now > next_status:
            next_status = now + 2
            print(f"{len(people)} people")
        if a.seconds and now - t0 > a.seconds:
            break
        time.sleep(max(0.0, 1.0 / fps - (time.time() - now)))


if __name__ == "__main__":
    main()
