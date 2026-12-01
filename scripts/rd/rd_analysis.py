"""Local analysis adapters used by the desktop R&D viewer."""

import json
import math
from bisect import bisect_left, bisect_right
from operator import itemgetter
from pathlib import Path
from queue import Empty, Queue
import subprocess
from tempfile import TemporaryFile
from threading import Thread
from time import monotonic

import cv2
import mediapipe as mp
import numpy as np


DIRECTORY = Path(__file__).resolve().parent
ROOT = DIRECTORY.parents[1]
MODEL = ROOT / ".tmp/web-public/player-model/efficientdet_lite0_int8.tflite"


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


def analyze_replay(video: Path, court: dict, publish, cancelled):
    if cancelled():
        return
    if not (ROOT / "node_modules/vite/package.json").is_file():
        raise RuntimeError("Run npm ci in this checkout to enable replay metrics.")
    with TemporaryFile() as errors:
        process = subprocess.Popen(
            ["node", str(DIRECTORY / "replay-cli.mjs"), str(video)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
            text=True, encoding="utf-8", errors="replace",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        messages = Queue()

        def read_messages():
            try:
                for line in process.stdout:
                    messages.put(line)
            finally:
                messages.put(None)

        reader = Thread(target=read_messages, daemon=True)
        reader.start()
        try:
            process.stdin.write(json.dumps(court) + "\n")
            process.stdin.flush()
            snapshot = {}
            deadline = monotonic() + 120
            while not cancelled():
                try:
                    line = messages.get(timeout=0.1)
                except Empty:
                    if monotonic() >= deadline:
                        raise RuntimeError("Replay analysis stopped responding.")
                    continue
                if line is None:
                    status = process.wait(timeout=5)
                    if status:
                        errors.seek(0)
                        detail = errors.read().decode("utf-8", errors="replace").strip().splitlines()
                        raise RuntimeError(detail[0] if detail else "Replay analysis could not finish.")
                    return
                deadline = monotonic() + 120
                snapshot.update(json.loads(line))
                publish(snapshot.copy())
        finally:
            try:
                process.stdin.close()  # Ending stdin asks the bridge to close its Chrome session.
            except BrokenPipeError:
                pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            reader.join(timeout=1)
            process.stdout.close()


def replay_metrics_at(snapshot, index):
    snapshot = snapshot or {}
    times = snapshot.get("timesUs", [])
    metrics = {"distances": [], "distanceStatus": "Analyzing…"}
    reasons = []
    for metric in ("elapsed", "shots", "speed"):
        runs = snapshot.get(metric)
        if runs and 0 <= index < len(times):
            _, display, reason = runs[bisect_right(runs, index, key=itemgetter(0)) - 1]
        elif times and not 0 <= index < len(times):
            display, reason = "Unavailable", "Replay analysis did not match this video frame."
        else:
            display, reason = "Analyzing…", None
        if display == "Analyzing…" and metric != "speed" and snapshot.get("activeFailed"):
            display, reason = "Unavailable", "Rally analysis did not reach this frame."
        metrics[metric] = display
        if reason:
            reasons.append(reason)

    distances = snapshot.get("distances")
    tracking = snapshot.get("tracking")
    if tracking is not None:
        metrics["distanceStatus"] = f"Tracking {tracking}%…"
    elif "tracking" in snapshot:
        metrics["distanceStatus"] = "Unavailable"
        if not distances:
            reasons.append("Near-side tracking did not find reliable player movement.")
    if distances and 0 <= index < len(times):
        time_us = times[index]
        elapsed_us = time_us - distances["startUs"]
        if 0 <= elapsed_us and time_us <= distances["endUs"]:
            for track in distances["tracks"]:
                edges = track["edges"]
                previous = bisect_left(edges, time_us, key=itemgetter(0)) - 1
                display = "—"
                if previous >= 0 and elapsed_us > 0:
                    start, end, length, prior_length, prior_time = edges[previous]
                    duration = min(time_us, end) - start
                    distance = prior_length + length * duration / (end - start)
                    coverage = math.floor(100 * (prior_time + duration) / elapsed_us + 0.5)
                    display = f"{distance:.1f} m · {coverage}% coverage"
                metrics["distances"].append((track["name"], display))
    metrics["note"] = " ".join(dict.fromkeys(reasons))
    return metrics


class CourtFrameAligner:
    """Match the fitted floor markings to the displayed frame."""

    def __init__(self, alignment):
        self.width = alignment["width"]
        self.height = alignment["height"]
        self.dark_markings = alignment.get("darkMarkings", False)
        # Match the translation bounds and line support checks in court-alignment.ts.
        max_x = math.ceil(self.width * 0.03)
        max_y = math.ceil(self.height * 0.03)
        dx, dy = np.meshgrid(np.arange(-max_x, max_x + 1), np.arange(-max_y, max_y + 1))
        self.dx, self.dy = dx.ravel(), dy.ravel()
        self.penalty = (np.abs(self.dx) + np.abs(self.dy)) * 0.001
        self.along = self.prepare_probes(alignment["along"])
        self.across = self.prepare_probes(alignment["across"])

    def prepare_probes(self, probes):
        x = self.dx[:, None] + [probe["x"] for probe in probes]
        y = self.dy[:, None] + [probe["y"] for probe in probes]
        side = np.array([probe["side"] for probe in probes])
        center = y * self.width + x
        valid = (x >= 4) & (x < self.width - 4) & (y >= 4) & (y < self.height - 4)
        return (
            np.where(valid, center, 0),
            np.where(valid, center - side, 0),
            np.where(valid, center + side, 0),
            valid,
        )

    def support(self, image, probes):
        center, first, second, valid = probes
        if self.dark_markings:
            contrast = np.minimum(image[first], image[second]) - image[center]
        else:
            contrast = image[center] - np.maximum(image[first], image[second])
        return ((contrast >= 8) & valid).mean(axis=1)

    def offset(self, bgr_frame) -> tuple[float, float] | None:
        source_height, source_width = bgr_frame.shape[:2]
        sampled = cv2.resize(bgr_frame, (self.width, self.height), interpolation=cv2.INTER_LINEAR)
        blue, green, red = np.moveaxis(sampled.astype(np.uint16), 2, 0)
        luminance = ((54 * red + 183 * green + 19 * blue) >> 8).astype(np.int16).ravel()
        along = self.support(luminance, self.along)
        across = self.support(luminance, self.across)
        combined = (along + across) / 2
        supported = (along >= 0.26) & (across >= 0.26) & (combined >= 0.40)
        if not supported.any():
            return None
        best = np.argmax(np.where(supported, combined - self.penalty, -np.inf))
        return self.dx[best] * source_width / self.width, self.dy[best] * source_height / self.height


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
