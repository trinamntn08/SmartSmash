"""Local analysis adapters used by the desktop R&D viewer."""

import json
from pathlib import Path
import subprocess

import cv2
import mediapipe as mp


DIRECTORY = Path(__file__).resolve().parent
MODEL = DIRECTORY.parents[1] / ".tmp/web-public/player-model/efficientdet_lite0_int8.tflite"


def analyze_court(video: Path) -> dict:
    try:
        result = subprocess.run(
            ["node", str(DIRECTORY / "court-cli.mjs"), str(video)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=245,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except FileNotFoundError as error:
        raise RuntimeError("Node.js 24 is required for court analysis.") from error
    except subprocess.TimeoutExpired as error:
        raise RuntimeError("Court analysis timed out decoding this video.") from error
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "Court analysis could not read this recording.")
    return json.loads(result.stdout)


class PersonDetector:
    """Use the app's model on the displayed frame for diagnostic person boxes."""

    def __init__(self):
        if not MODEL.is_file():
            raise RuntimeError("Start with npm run rd:viewer to prepare the person detection model.")
        try:
            self.detector = mp.tasks.vision.ObjectDetector.create_from_options(
                mp.tasks.vision.ObjectDetectorOptions(
                    base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL)),
                    running_mode=mp.tasks.vision.RunningMode.IMAGE,
                    score_threshold=0.28,
                    max_results=12,
                    category_allowlist=["person"],
                )
            )
        except (ValueError, RuntimeError) as error:
            raise RuntimeError("Could not load the local person detection model.") from error

    def detect(self, bgr_frame) -> list[tuple[int, int, int, int, float]]:
        height, width = bgr_frame.shape[:2]
        rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        boxes = []
        for detection in self.detector.detect(image).detections:
            box = detection.bounding_box
            left = max(0, box.origin_x)
            top = max(0, box.origin_y)
            right = min(width, box.origin_x + box.width)
            bottom = min(height, box.origin_y + box.height)
            if left < right and top < bottom and detection.categories:
                boxes.append((left, top, right, bottom, detection.categories[0].score))
        return boxes

    def close(self):
        self.detector.close()
