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
    the same camera never are (two people standing close together stay two people).
    Camera by camera, the detections of one camera are matched one-to-one (optimally) to the people found so far. A greedy
    match goes wrong when two people stand close together: one detection lands on the wrong person and the other detection
    of the same camera then becomes a ghost."""
    by_cam: dict = {}
    for m in measurements:
        by_cam.setdefault(m[3], []).append(m)
    clusters: list[dict] = []
    for lst in sorted(by_cam.values(), key=len, reverse=True):
        free = list(lst)
        if clusters:
            cost = np.array([[math.hypot(m[0] - c["x"], m[1] - c["y"]) for c in clusters] for m in lst])
            cost[cost >= merge_dist] = 1e6
            free = []
            taken = set()
            for r, c in zip(*linear_sum_assignment(cost)):
                if cost[r, c] < 1e6:
                    x, y, w, _ = lst[r]
                    cl = clusters[c]
                    tw = cl["w"] + w
                    cl["x"] = (cl["x"] * cl["w"] + x * w) / tw
                    cl["y"] = (cl["y"] * cl["w"] + y * w) / tw
                    cl["w"] = tw
                    taken.add(r)
            free = [m for r, m in enumerate(lst) if r not in taken]
        for x, y, w, _ in free:
            clusters.append({"x": x, "y": y, "w": w})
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
    hidden: bool = False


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
    dup_hits: int = 15                # only a track that was just born counts as a duplicate
    cross_age: float = 6.0            # how long a person next to another one may stay unseen (merged into one blob)
    cross_dist: float = 1.0
    max_group: int = 2                # only pairs: in a crowd everybody is near somebody
    tracks: list = field(default_factory=list)
    _next: int = 1

    def update(self, detections, dt: float):
        """detections: [(x, y), ...]. Returns the confirmed people as [{'id', 'x', 'y', 'vx', 'vy'}, ...]."""
        for t in self.tracks:                                           # predict
            t.x += t.vx * dt
            t.y += t.vy * dt
        used_t: set = set()
        used_d: set = set()
        # People right next to each other: when the cameras see fewer blobs than there are people in the group, they have
        # merged into one blob. The whole group then moves along with the blob and everybody keeps their own offset in it,
        # so everybody still has the right number when they part again.
        n = len(self.tracks)
        grp = list(range(n))

        def root(i):
            while grp[i] != i:
                grp[i] = grp[grp[i]]
                i = grp[i]
            return i
        for a in range(n):
            for b in range(a + 1, n):
                A, B = self.tracks[a], self.tracks[b]
                if A.confirmed and B.confirmed and math.hypot(A.x - B.x, A.y - B.y) < self.cross_dist:
                    grp[root(a)] = root(b)
        groups: dict = {}
        for i in range(n):
            groups.setdefault(root(i), []).append(i)
        for idx in groups.values():
            if len(idx) < 2 or len(idx) > self.max_group:
                continue
            D = [j for j, d in enumerate(detections) if j not in used_d
                 and any(math.hypot(self.tracks[i].x - d[0], self.tracks[i].y - d[1]) < self.gate for i in idx)]
            if not D or len(D) >= len(idx):
                continue
            cx = sum(self.tracks[i].x for i in idx) / len(idx)
            cy = sum(self.tracks[i].y for i in idx) / len(idx)
            dx = sum(detections[j][0] for j in D) / len(D) - cx
            dy = sum(detections[j][1] for j in D) / len(D) - cy
            # the longest known people take the blobs; the others walk along unseen, for a limited time only
            for rank, i in enumerate(sorted(idx, key=lambda k: -self.tracks[k].hits)):
                t = self.tracks[i]
                t.x += self.alpha * dx
                t.y += self.alpha * dy
                t.vx *= 0.97
                t.vy *= 0.97
                used_t.add(i)
                if rank < len(D):
                    t.hits += 1
                    t.missed = 0.0
                    t.hidden = False
                else:
                    t.missed += dt
                    t.hidden = True
            used_d.update(D)
        rows = [i for i in range(n) if i not in used_t]
        cols = [j for j in range(len(detections)) if j not in used_d]
        matched = set()
        if rows and cols:
            cost = np.array([[math.hypot(self.tracks[i].x - detections[j][0], self.tracks[i].y - detections[j][1]) for j in cols] for i in rows])
            cost[cost > self.gate] = 1e6
            for r, c in zip(*linear_sum_assignment(cost)):
                if cost[r, c] < 1e6:
                    matched.add((rows[r], cols[c]))
        used_t |= {r for r, _ in matched}
        used_d |= {c for _, c in matched}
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
        for i, t in enumerate(self.tracks):                             # unseen: next to somebody else it is most likely merged into their blob
            if i not in used_t:
                t.missed += dt
                t.hidden = t.confirmed and any(o is not t and o.confirmed and math.hypot(o.x - t.x, o.y - t.y) < self.cross_dist for o in self.tracks)
                k = 0.985 if t.hidden else 0.9
                t.vx *= k
                t.vy *= k
        for j, (mx, my) in enumerate(detections):                       # new people
            if j not in used_d:
                self.tracks.append(Track(self._next, mx, my))
                self._next += 1
        self.tracks = [t for t in self.tracks if t.missed <= ((self.cross_age if t.hidden else self.max_age) if t.confirmed else 0.3)]
        dup = set()                                                     # one person split in two by the cameras: a track that was just born next to an older one goes
        for a in range(len(self.tracks)):
            for b in range(a + 1, len(self.tracks)):
                A, B = self.tracks[a], self.tracks[b]
                if id(A) in dup or id(B) in dup or math.hypot(A.x - B.x, A.y - B.y) > self.dup_dist:
                    continue
                young = B if A.hits >= B.hits else A
                if young.hits < self.dup_hits:
                    dup.add(id(young))
        if dup:
            self.tracks = [t for t in self.tracks if id(t) not in dup]
        return [{"id": t.id, "x": round(t.x, 3), "y": round(t.y, 3), "vx": round(t.vx, 3), "vy": round(t.vy, 3)}
                for t in self.tracks if t.confirmed]
