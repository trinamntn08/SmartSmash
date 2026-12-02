"""Run trusted local checkpoints on batches of sampled SmartFlow frames."""

import base64
import contextlib
import json
import sys
from pathlib import Path


def detect(model, kind, images, threshold):
    results = model.predict(images, classes=[0], imgsz=640, conf=threshold,
                            max_det=34, device="cpu", verbose=False)
    samples = []
    for result in results:
        boxes = []
        keypoints = result.keypoints if kind == "pose" else None
        joints = keypoints.xyn.tolist() if keypoints is not None else []
        scores = keypoints.conf.tolist() if joints and keypoints.conf is not None else []
        for i, (bounds, score) in enumerate(zip(result.boxes.xyxyn.tolist(), result.boxes.conf.tolist())):
            left, top, right, bottom = bounds
            box = dict(x=left, y=top, width=right-left, height=bottom-top, score=score)
            if scores:
                arms = {}
                for side, indices in (("left", (5, 7, 9)), ("right", (6, 8, 10))):
                    confidence = min(scores[i][j] for j in indices)
                    if confidence >= 0.30:
                        arm = {name: dict(zip(("x", "y"), joints[i][j]))
                               for name, j in zip(("shoulder", "elbow", "wrist"), indices)}
                        arms[side] = dict(arm, confidence=confidence)
                box["arms"] = arms
            boxes.append(box)
        samples.append(boxes)
    return samples


def main():
    # Reserve stdout for one JSON reply per batch, including during initial library setup.
    output = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        import cv2
        import numpy as np
        from ultralytics import YOLO

        models = {}
        paths = dict(zip(("pose", "shuttle"), map(Path, sys.argv[1:])))
        for line in sys.stdin.buffer:
            try:
                request = json.loads(line)
                kind = request["model"]
                if kind not in models:
                    model = YOLO(str(paths[kind]))
                    task = "pose" if kind == "pose" else "detect"
                    if model.task != task or 0 not in model.names:
                        raise ValueError(f"{paths[kind].name} must supply a {task} model with class 0.")
                    models[kind] = model
                images = [cv2.imdecode(np.frombuffer(base64.b64decode(data, validate=True), np.uint8),
                                       cv2.IMREAD_COLOR) for data in request["images"]]
                if any(image is None for image in images):
                    raise ValueError("Could not decode the sampled images.")
                reply = {"boxes": detect(models[kind], kind, images, request["threshold"])}
            except Exception as error:
                reply = {"error": str(error)}
            print(json.dumps(reply, allow_nan=False, separators=(",", ":")), file=output, flush=True)


if __name__ == "__main__":
    main()
