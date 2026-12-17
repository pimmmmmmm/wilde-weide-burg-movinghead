"""Tests with imaginary cameras: python tracker/test_fusion.py"""
import math
import os
import random
import sys
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from calibrate import compute_homography
from fusion import Camera, Tracker, fuse, apply_homography


def make_camera(cam_id, pos, rnd):
    """A camera at pos, looking at the floor: pinhole model, so the image really is a perspective view of the floor."""
    f, cx, cy = 900.0, 640.0, 360.0
    target = np.array([0.0, 0.0, 0.0])
    eye = np.array([pos[0], pos[1], 6.5])
    fwd = target - eye
    fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, [0, 0, 1.0])
    right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    R = np.stack([right, -up, fwd])                          # world -> camera (x right, y down, z forward)

    def to_image(x, y, z=0.0):
        p = R @ (np.array([x, y, z]) - eye)
        return f * p[0] / p[2] + cx, f * p[1] / p[2] + cy
    return to_image


class FusionTests(unittest.TestCase):
    def test_calibration_recovers_the_floor(self):
        rnd = random.Random(1)
        to_img = make_camera("A", (-9, -6), rnd)
        marks = [(-6, -4), (6, -4), (6, 4), (-6, 4), (0, 0)]
        img = [to_img(*m) for m in marks]
        H, mean_err, max_err = compute_homography(img, marks)
        self.assertLess(max_err, 1e-6)
        x, y = apply_homography(H, *to_img(3.3, -1.7))
        self.assertAlmostEqual(x, 3.3, places=6)
        self.assertAlmostEqual(y, -1.7, places=6)

    def test_a_bad_mark_shows_in_the_error(self):
        to_img = make_camera("A", (-9, -6), random.Random(1))
        marks = [(-6, -4), (6, -4), (6, 4), (-6, 4), (0, 0), (3, 2)]
        img = [to_img(*m) for m in marks]
        img[5] = (img[5][0] + 60, img[5][1] - 40)
        _, mean_err, max_err = compute_homography(img, marks)
        self.assertGreater(max_err, 0.1)

    def test_cameras_merge_but_two_people_in_one_camera_do_not(self):
        out = fuse([(1.0, 1.0, 1.0, "A"), (1.2, 1.1, 1.0, "B"), (1.3, 1.0, 1.0, "A")], merge_dist=0.7)
        self.assertEqual(len(out), 2)                        # the two from camera A stay two people

    def test_tracking_keeps_ids_and_follows_walking_people(self):
        rnd = random.Random(3)
        cams = []
        for cid, pos in [("A", (-9, -6)), ("B", (9, -6)), ("C", (0, 6))]:
            to_img = make_camera(cid, pos, rnd)
            marks = [(-6, -4), (6, -4), (6, 4), (-6, 4), (0, 0)]
            H, _, _ = compute_homography([to_img(*m) for m in marks], marks)
            cams.append((Camera(cid, H, pos), to_img))
        walkers = [{"x": -5.0, "y": -2.0, "vx": 0.9, "vy": 0.3}, {"x": 5.0, "y": 2.0, "vx": -1.0, "vy": -0.2}, {"x": 0.0, "y": -4.0, "vx": 0.1, "vy": 0.8}]
        tracker, dt, ids_seen, errs = Tracker(), 0.04, {}, []
        for step in range(500):
            for w in walkers:
                w["x"] += w["vx"] * dt
                w["y"] += w["vy"] * dt
            ms = []
            for cam, to_img in cams:
                boxes = []
                for w in walkers:
                    if rnd.random() < 0.2:                   # this camera misses this person now and then
                        continue
                    u, v = to_img(w["x"], w["y"])
                    u, v = u + rnd.gauss(0, 3), v + rnd.gauss(0, 3)     # three pixels of noise
                    boxes.append((u - 20, v - 150, u + 20, v, 0.8))
                ms += [(x, y, wt, cam.id) for x, y, wt in cam.foot_points(boxes)]
            people = tracker.update(fuse(ms), dt)
            if step > 40:
                for i, w in enumerate(walkers):
                    near = [p for p in people if math.hypot(p["x"] - w["x"], p["y"] - w["y"]) < 0.5]
                    self.assertEqual(len(near), 1, f"step {step}: walker {i} has {len(near)} tracks")
                    ids_seen.setdefault(i, set()).add(near[0]["id"])
                    errs.append(math.hypot(near[0]["x"] - w["x"], near[0]["y"] - w["y"]))
        for i, ids in ids_seen.items():
            self.assertEqual(len(ids), 1, f"walker {i} changed id: {ids}")
        self.assertLess(float(np.mean(errs)), 0.15)
        self.assertLess(max(errs), 0.5)

    def test_a_person_who_leaves_disappears(self):
        tr = Tracker()
        for _ in range(10):
            tr.update([(1.0, 1.0)], 0.04)
        self.assertEqual(len(tr.update([(1.0, 1.0)], 0.04)), 1)
        for _ in range(40):
            people = tr.update([], 0.04)
        self.assertEqual(people, [])

    def test_people_walking_into_each_other_keep_their_numbers(self):
        rnd = random.Random(3)
        bad = 0
        for off in (0.0, 0.4, 0.8):
            for _ in range(6):
                tr = Tracker()
                born, a_id, b_id = set(), None, None
                for step in range(25 * 10):
                    t = step / 25
                    ax, bx = -4 + t, 4 - t                              # they walk through each other
                    ay, by = -off / 2, off / 2
                    meas = []
                    for cam in "ABCD":
                        for (x, y) in ((ax, ay), (bx, by)):
                            if abs(ax - bx) < 0.9 and rnd.random() < 0.5:    # close together: half the cameras see only a blob
                                x, y = (ax + bx) / 2, (ay + by) / 2
                            if rnd.random() < 0.9:
                                meas.append((x + rnd.gauss(0, 0.15), y + rnd.gauss(0, 0.15), 1.0, cam))
                    out = tr.update(fuse(meas, 0.9), 1 / 25)
                    born |= {p["id"] for p in out}
                bad += max(0, len(born) - 2)
        self.assertLessEqual(bad, 2, f"{bad} new numbers while people walked through each other")


if __name__ == "__main__":
    unittest.main()
