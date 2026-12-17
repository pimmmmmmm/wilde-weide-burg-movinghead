"""From people in camera images to people on the floor.

Every camera sees the people from the side or from above. The point where somebody's feet touch the floor (the bottom
middle of the box around them) is mapped to the floor in metres with a homography that calibrate.py makes from a few
marks on the floor. Detections from several cameras are merged into one measurement per person, and a small tracker
gives every person a number that stays the same while they walk, with a speed for the lights to look ahead with.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment


def apply_homography(H: np.ndarray, u: float, v: float) -> tuple[float, float]:
    p = H @ np.array([u, v, 1.0])
    return float(p[0] / p[2]), float(p[1] / p[2])


@dataclass
class Camera:
    id: str
    H: np.ndarray                                    # image pixels -> floor metres
    position: tuple[float, float] | None = None      # where the camera hangs (x, y); nearer cameras are trusted more
    min_conf: float = 0.35

    def foot_points(self, boxes) -> list[tuple[float, float, float]]:
        """boxes: [(x1, y1, x2, y2, conf), ...] in pixels -> [(x, y, weight), ...] on the floor."""
        out = []
        for x1, y1, x2, y2, conf in boxes:
            if conf < self.min_conf:
                continue
            x, y = apply_homography(self.H, (x1 + x2) / 2.0, y2)
            w = 1.0
            if self.position is not None:
                w = 1.0 / (1.0 + math.hypot(x - self.position[0], y - self.position[1])) ** 2
            out.append((x, y, w * conf))
        return out


def fuse(measurements, merge_dist: float = 0.7):
    """measurements: [(x, y, weight, camera_id), ...] -> [(x, y), ...], one per person.
    Detections from different cameras within merge_dist of each other are the same person. Two detections from
    the same camera never are (two people standing close together stay two people)."""
    clusters: list[dict] = []
    for x, y, w, cam in sorted(measurements, key=lambda m: -m[2]):
        best, bd = None, merge_dist
        for c in clusters:
            if cam in c["cams"]:
                continue
            d = math.hypot(x - c["x"], y - c["y"])
            if d < bd:
                best, bd = c, d
        if best is None:
            clusters.append({"x": x, "y": y, "w": w, "cams": {cam}})
        else:
            tw = best["w"] + w
            best["x"] = (best["x"] * best["w"] + x * w) / tw
            best["y"] = (best["y"] * best["w"] + y * w) / tw
            best["w"] = tw
            best["cams"].add(cam)
    return [(c["x"], c["y"]) for c in clusters]


@dataclass
class Track:
    id: int
    x: float
    y: float
    vx: float = 0.0
    vy: float = 0.0
    hits: int = 1
    missed: float = 0.0
    confirmed: bool = False


@dataclass
class Tracker:
    """Constant velocity tracker with an alpha-beta filter. A person gets an id after confirm_hits detections in a
    row and loses it after max_age seconds without one."""
    gate: float = 1.2                 # furthest a detection can be from where a person is expected, metres
    alpha: float = 0.55
    beta: float = 0.15
    confirm_hits: int = 3
    max_age: float = 1.0
    max_speed: float = 4.0
    dup_dist: float = 0.5
    tracks: list = field(default_factory=list)
    _next: int = 1

    def update(self, detections, dt: float):
        """detections: [(x, y), ...]. Returns the confirmed people as [{'id', 'x', 'y', 'vx', 'vy'}, ...]."""
        for t in self.tracks:                                           # predict
            t.x += t.vx * dt
            t.y += t.vy * dt
        if self.tracks and detections:
            cost = np.array([[math.hypot(t.x - d[0], t.y - d[1]) for d in detections] for t in self.tracks])
            cost[cost > self.gate] = 1e6
            rows, cols = linear_sum_assignment(cost)
            matched = {(r, c) for r, c in zip(rows, cols) if cost[r, c] < 1e6}
        else:
            matched = set()
        used_t = {r for r, _ in matched}
        used_d = {c for _, c in matched}
        for r, c in matched:                                            # correct
            t, (mx, my) = self.tracks[r], detections[c]
            rx, ry = mx - t.x, my - t.y
            t.x += self.alpha * rx
            t.y += self.alpha * ry
            if dt > 1e-3:
                t.vx += self.beta * rx / dt
                t.vy += self.beta * ry / dt
                sp = math.hypot(t.vx, t.vy)
                if sp > self.max_speed:
                    t.vx *= self.max_speed / sp
                    t.vy *= self.max_speed / sp
            t.hits += 1
            t.missed = 0.0
            if t.hits >= self.confirm_hits:
                t.confirmed = True
        for i, t in enumerate(self.tracks):
            if i not in used_t:
                t.missed += dt
                t.vx *= 0.9
                t.vy *= 0.9
        for j, (mx, my) in enumerate(detections):                       # new people
            if j not in used_d:
                self.tracks.append(Track(self._next, mx, my))
                self._next += 1
        self.tracks = [t for t in self.tracks if t.missed <= (self.max_age if t.confirmed else 0.3)]
        dup = set()                                                     # one person split in two by the cameras: the younger track goes
        for a in range(len(self.tracks)):
            for b in range(a + 1, len(self.tracks)):
                A, B = self.tracks[a], self.tracks[b]
                if id(A) in dup or id(B) in dup or math.hypot(A.x - B.x, A.y - B.y) > self.dup_dist:
                    continue
                dup.add(id(B) if A.hits >= B.hits else id(A))
        if dup:
            self.tracks = [t for t in self.tracks if id(t) not in dup]
        return [{"id": t.id, "x": round(t.x, 3), "y": round(t.y, 3), "vx": round(t.vx, 3), "vy": round(t.vy, 3)}
                for t in self.tracks if t.confirmed]
