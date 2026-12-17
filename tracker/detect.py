"""People in a camera frame: boxes (x1, y1, x2, y2, confidence)."""
from __future__ import annotations
import numpy as np


class PersonDetector:
    def __init__(self, model: str = "yolov8n.pt", imgsz: int = 640, conf: float = 0.3, device=None):
        self.imgsz, self.conf, self.device = imgsz, conf, device
        self.yolo = None
        try:
            from ultralytics import YOLO
            self.yolo = YOLO(model)
        except Exception as e:                       # no ultralytics or no weights: weaker fallback
            import cv2
            print(f"YOLO not available ({e}); falling back on the OpenCV HOG detector, which is much less reliable")
            self.hog = cv2.HOGDescriptor()
            self.hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())

    def __call__(self, frame: np.ndarray):
        if self.yolo is not None:
            r = self.yolo.predict(frame, imgsz=self.imgsz, conf=self.conf, classes=[0], device=self.device, verbose=False)[0]
            return [(*map(float, b[:4]), float(c)) for b, c in zip(r.boxes.xyxy.cpu().numpy(), r.boxes.conf.cpu().numpy())]
        rects, weights = self.hog.detectMultiScale(frame, winStride=(8, 8), padding=(8, 8), scale=1.05)
        return [(float(x), float(y), float(x + w), float(y + h), float(min(1.0, max(0.0, s)))) for (x, y, w, h), s in zip(rects, np.ravel(weights))]
