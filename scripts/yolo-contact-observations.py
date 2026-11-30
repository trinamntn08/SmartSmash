"""Collect local YOLO observations at exact decoded frame ordinals for contact experiments."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from time import perf_counter


def model_digest(path):
    with path.open("rb") as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def video_size(video):
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height", "-of", "json", str(video),
    ])
    stream, = json.loads(probe)["streams"]
    return stream["width"], stream["height"]


def crop_arg(text):
    try:
        x, y, width, height = (int(part) for part in text.split(":"))
    except ValueError as error:
        raise argparse.ArgumentTypeError("Use x:y:width:height in source pixels.") from error
    if min(x, y) < 0 or min(width, height) < 1:
        raise argparse.ArgumentTypeError("The crop must have non-negative coordinates and positive dimensions.")
    return x, y, width, height


def frame_batches(video, start, end, crop, batch_size):
    import numpy as np

    x, y, width, height = crop
    limit = [] if end is None else ["-frames:v", str(end - start + 1)]
    filters = f"trim=start_frame={start},crop={width}:{height}:{x}:{y}:exact=1"
    command = ["ffmpeg", "-v", "error", "-threads", "2", "-noautorotate", "-i", str(video),
               "-map", "0:v:0", "-an", "-vf", filters, "-fps_mode", "passthrough",
               *limit, "-threads", "1", "-pix_fmt", "bgr24", "-f", "rawvideo", "-"]
    frame_bytes = width * height * 3
    with subprocess.Popen(command, stdout=subprocess.PIPE) as decoder:
        try:
            while True:
                data = decoder.stdout.read(frame_bytes * batch_size)
                if not data:
                    break
                if len(data) % frame_bytes:
                    raise ValueError("FFmpeg returned an incomplete video frame.")
                frames = np.frombuffer(data, dtype=np.uint8).reshape(-1, height, width, 3)
                yield list(frames)
            if decoder.wait() != 0:
                raise ValueError("FFmpeg could not decode the requested video frames.")
        finally:
            # Stop decoding if a model raises or the caller cancels mid-batch.
            if decoder.poll() is None:
                decoder.kill()


def point(x, y, crop):
    return {"x": round(float(x) + crop[0], 3), "y": round(float(y) + crop[1], 3)}


def poses(result, crop):
    if result.keypoints is None or result.keypoints.conf is None:
        return []
    boxes = result.boxes.xyxy.cpu().numpy()
    coordinates = result.keypoints.xy.cpu().numpy()
    confidence = result.keypoints.conf.cpu().numpy()
    players = []
    for (left, top, right, bottom), joints, scores in zip(boxes, coordinates, confidence):
        arms = {}
        for side, shoulder, elbow, wrist in (("left", 5, 7, 9), ("right", 6, 8, 10)):
            reliability = min(scores[shoulder], scores[elbow], scores[wrist])
            if reliability >= 0.30:
                arms[side] = {
                    "shoulder": point(*joints[shoulder], crop),
                    "elbow": point(*joints[elbow], crop),
                    "wrist": point(*joints[wrist], crop),
                    "confidence": round(float(reliability), 4),
                }
        if arms:
            players.append({
                "center": point((left + right) / 2, (top + bottom) / 2, crop),
                "height": round(float(bottom - top), 3),
                "arms": arms,
            })
    return players


def shuttles(result, crop):
    boxes = result.boxes.xyxy.cpu().numpy()
    scores = result.boxes.conf.cpu().numpy()
    return [
        {**point((left + right) / 2, (top + bottom) / 2, crop), "confidence": round(float(score), 4)}
        for (left, top, right, bottom), score in zip(boxes, scores)
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--cancel-file", type=Path, help="Stop after the current batch if this file appears")
    parser.add_argument("--pose-model", type=Path)
    parser.add_argument("--shuttle-model", type=Path)
    parser.add_argument("--shuttle-class", type=int, default=0)
    parser.add_argument("--start-frame", type=int, default=0, help="First zero-based decoded frame")
    parser.add_argument("--end-frame", type=int, help="Last zero-based decoded frame, inclusive")
    parser.add_argument("--crop", type=crop_arg, help="Optional development crop as x:y:width:height")
    parser.add_argument("--image-size", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()

    if not args.pose_model and not args.shuttle_model:
        parser.error("Supply a local pose model, shuttle model, or both.")
    paths = (args.video, args.pose_model, args.shuttle_model)
    if any(path and not path.is_file() for path in paths):
        parser.error("The video and model paths must point to existing local files.")
    if args.output.resolve() in [path.resolve() for path in paths if path]:
        parser.error("Choose an output path separate from the video and model files.")
    if args.start_frame < 0 or (args.end_frame is not None and args.end_frame < args.start_frame):
        parser.error("The frame range must be ordered and non-negative.")
    if min(args.batch, args.image_size) < 1 or args.shuttle_class < 0:
        parser.error("Choose a positive batch and image size and a non-negative shuttle class.")
    if args.cancel_file and args.cancel_file.exists():
        return

    args.output.parent.mkdir(parents=True, exist_ok=True)
    os.environ["YOLO_AUTOINSTALL"] = "false"
    if "YOLO_CONFIG_DIR" not in os.environ:
        config_dir = args.output.parent / ".ultralytics"
        config_dir.mkdir(parents=True, exist_ok=True)
        os.environ["YOLO_CONFIG_DIR"] = str(config_dir.resolve())
    from ultralytics import YOLO, __version__, settings
    import torch

    settings.update({"sync": False})
    if args.device == "cpu":
        torch.set_num_threads(min(4, os.cpu_count() or 1))
    width, height = video_size(args.video)
    crop = args.crop or (0, 0, width, height)
    if crop[0] + crop[2] > width or crop[1] + crop[3] > height:
        parser.error("The crop extends outside the coded video frame.")

    models = {}
    if args.pose_model:
        models["pose"] = (YOLO(str(args.pose_model)), args.pose_model, "pose", 0)
    if args.shuttle_model:
        models["shuttle"] = (YOLO(str(args.shuttle_model)), args.shuttle_model, "detect", args.shuttle_class)
    for model, path, task, class_id in models.values():
        if model.task != task or class_id not in model.names:
            parser.error(f"{path.name} must supply a {task} model with class {class_id}.")
    started = perf_counter()
    observations = []
    inference_seconds = dict.fromkeys(models, 0.0)

    def predict(kind, images, confidence, maximum):
        if kind not in models:
            return None
        model, _, _, class_id = models[kind]
        start = perf_counter()
        result = model.predict(images, imgsz=args.image_size, device=args.device, classes=[class_id],
                               conf=confidence, max_det=maximum, verbose=False)
        inference_seconds[kind] += perf_counter() - start
        return result

    for batch in frame_batches(args.video, args.start_frame, args.end_frame, crop, args.batch):
        if args.cancel_file and args.cancel_file.exists():
            return
        pose = predict("pose", batch, 0.25, 12)
        shuttle = predict("shuttle", batch, 0.15, 5)
        for index in range(len(batch)):
            frame = {"frame": args.start_frame + len(observations)}
            if pose is not None:
                frame["players"] = poses(pose[index], crop)
            if shuttle is not None:
                frame["shuttles"] = shuttles(shuttle[index], crop)
            observations.append(frame)

    if args.cancel_file and args.cancel_file.exists():
        return
    if not observations or (args.end_frame is not None and observations[-1]["frame"] != args.end_frame):
        parser.error("The requested decoded frame range extends past the video.")
    report = {
        "schemaVersion": 1, "sourceSha256": model_digest(args.video), "width": width, "height": height,
        "crop": crop, "imageSize": args.image_size, "runtime": f"ultralytics {__version__}",
        "device": args.device, "batchSize": args.batch,
        "durationMs": round((perf_counter() - started) * 1000),
        "inferenceMs": {kind: round(seconds * 1000) for kind, seconds in inference_seconds.items()},
        "models": {
            kind: {"name": path.name, "sha256": model_digest(path), "classId": class_id, "label": model.names[class_id]}
            for kind, (model, path, _, class_id) in models.items()
        },
        "frames": observations,
    }
    args.output.write_text(json.dumps(report, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(observations)} frames to {args.output}.")


if __name__ == "__main__":
    main()
