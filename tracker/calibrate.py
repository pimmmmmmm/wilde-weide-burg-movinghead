"""Make the homography of one camera: image pixels -> floor metres.

Put four or more marks on the floor (tape, cones) that the camera can see, and measure where they are in the same
coordinates as config/venue.json: metres, x and y along the floor, 0,0 in the middle of the truss.

  python tracker/calibrate.py --camera A --source rtsp://... --marks "-6,-4  6,-4  6,4  -6,4"
  python tracker/calibrate.py --camera A --image frame.jpg --marks "..."

A window opens with a frame. Click the marks in the order you gave them, press Enter. The result goes to
tracker/calibration/<camera>.json, which cameras.json points at. The error that is printed is the average distance
in metres between where a mark is and where the homography puts it. Under 0.1 is good, over 0.3 means a mark was
mis-clicked or mis-measured.
"""
from __future__ import annotations
import argparse
import json
import os

import numpy as np


def compute_homography(image_pts, world_pts):
    import cv2
    img = np.asarray(image_pts, dtype=np.float64)
    wld = np.asarray(world_pts, dtype=np.float64)
    if len(img) < 4 or len(img) != len(wld):
        raise ValueError("need at least four marks, and as many clicks as marks")
    H, _ = cv2.findHomography(img, wld, method=0 if len(img) == 4 else cv2.RANSAC, ransacReprojThreshold=0.25)
    if H is None:
        raise ValueError("the marks do not give a homography (are they in one line?)")
    err = []
    for (u, v), (x, y) in zip(img, wld):
        p = H @ np.array([u, v, 1.0])
        err.append(float(np.hypot(p[0] / p[2] - x, p[1] / p[2] - y)))
    return H, float(np.mean(err)), float(np.max(err))


def parse_marks(text):
    return [tuple(float(c) for c in part.split(",")) for part in text.split()]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--camera", required=True)
    ap.add_argument("--source", help="camera url or device number")
    ap.add_argument("--image", help="a saved frame instead of a live camera")
    ap.add_argument("--marks", required=True, help='floor marks in metres, "x,y x,y x,y x,y"')
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "calibration"))
    a = ap.parse_args()
    import cv2
    if a.image:
        frame = cv2.imread(a.image)
    else:
        cap = cv2.VideoCapture(int(a.source) if str(a.source).isdigit() else a.source)
        for _ in range(5):
            ok, frame = cap.read()
        cap.release()
    if frame is None:
        raise SystemExit("could not get a frame")
    world = parse_marks(a.marks)
    clicks = []
    win = f"camera {a.camera}: click the {len(world)} marks in order, Enter when done, Backspace undoes"

    def on_mouse(ev, x, y, *_):
        if ev == cv2.EVENT_LBUTTONDOWN and len(clicks) < len(world):
            clicks.append((x, y))

    cv2.namedWindow(win)
    cv2.setMouseCallback(win, on_mouse)
    while True:
        view = frame.copy()
        for i, (x, y) in enumerate(clicks):
            cv2.circle(view, (x, y), 6, (0, 255, 255), 2)
            cv2.putText(view, f"{i + 1}: {world[i][0]},{world[i][1]}", (x + 8, y - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 255), 2)
        cv2.imshow(win, view)
        k = cv2.waitKey(30) & 255
        if k in (13, 10) and len(clicks) == len(world):
            break
        if k == 8 and clicks:
            clicks.pop()
        if k == 27:
            raise SystemExit("cancelled")
    cv2.destroyAllWindows()
    H, mean_err, max_err = compute_homography(clicks, world)
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, f"{a.camera}.json")
    with open(path, "w") as f:
        json.dump({"camera": a.camera, "homography": H.tolist(), "marks_image": clicks, "marks_world": world,
                   "mean_error_m": mean_err, "max_error_m": max_err}, f, indent=2)
    print(f"saved {path}: mean error {mean_err:.3f} m, worst {max_err:.3f} m")


if __name__ == "__main__":
    main()
