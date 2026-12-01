"""Native playback and frame-synchronized overlays for SmartSmash experiments."""

import argparse
import math
import tkinter as tk
from dataclasses import dataclass
from pathlib import Path
from queue import Empty, Queue
from threading import Condition, Event, Thread
from time import monotonic
from tkinter import filedialog, ttk

import cv2
import numpy as np
from PIL import Image, ImageTk

from rd_analysis import CourtFrameAligner, PersonDetector, analyze_court, analyze_replay, player_box_labels, replay_metrics_at


@dataclass(eq=False)
class Frame:
    index: int
    time_ms: float
    bgr: np.ndarray


class LatestJob:
    """Keep one requested job while the worker finishes its current operation."""

    def __init__(self, process, results, *, daemon=True):
        self.condition = Condition()
        self.pending = None
        self.closed = False
        self.thread = Thread(target=process, args=(self.next, results), daemon=daemon)
        self.thread.start()

    def next(self):
        with self.condition:
            self.condition.wait_for(lambda: self.pending is not None or self.closed)
            job = self.pending
            self.pending = None
            return job

    def submit(self, job):
        with self.condition:
            self.pending = job
            self.condition.notify()

    def clear(self):
        with self.condition:
            self.pending = None

    def close(self):
        with self.condition:
            self.pending = None
            self.closed = True
            self.condition.notify()


def court_worker(next_job, results):
    while (job := next_job()) is not None:
        token, path = job
        try:
            results.put(("court", token, analyze_court(path), None))
        except Exception as error:
            results.put(("court", token, None, str(error)))


def replay_worker(next_job, results):
    while (job := next_job()) is not None:
        token, path, court, frame_count, cancel = job
        published = False

        def publish(snapshot):
            nonlocal published
            if not cancel.is_set():
                published = True
                results.put(("replay", token, snapshot, None))

        try:
            if cancel.is_set():
                continue
            source_court = {**court, "nativeFrameCount": frame_count} if frame_count else court
            analyze_replay(path, source_court, publish, cancel.is_set)
            if not published and not cancel.is_set():
                results.put(("replay", token, None, "Replay analysis returned no measurements."))
        except Exception as error:
            if not cancel.is_set():
                results.put(("replay", token, None, str(error)))


def person_worker(next_job, results):
    detector = None
    try:
        while (job := next_job()) is not None:
            token, bgr = job
            try:
                if detector is None:
                    detector = PersonDetector()
                results.put(("people", token, detector.detect(bgr), None))
            except Exception as error:
                results.put(("people", token, None, str(error)))
                if detector is not None:
                    detector.close()
                    detector = None
    finally:
        if detector is not None:
            detector.close()


def format_time(milliseconds):
    total = max(0, round(milliseconds))
    seconds, fraction = divmod(total, 1000)
    minutes, seconds = divmod(seconds, 60)
    return f"{minutes:02d}:{seconds:02d}.{fraction:03d}"


def player_color(identifier, fallback_index=0):
    colors = ("#FF786A", "#59D6F3", "#FFCE68", "#C58AF9")
    index = int(identifier) - 1 if identifier.isdecimal() else fallback_index
    return colors[index % len(colors)]


class CourtMap(tk.Frame):
    background = "#0D1D28"

    def __init__(self, parent):
        super().__init__(parent, bg=self.background, highlightbackground="#395463", highlightthickness=1)
        self.payload = None
        self.status = tk.StringVar(master=self)
        tk.Label(self, text="Court map", bg=self.background, fg="#F1F8FC", font=("Segoe UI", 11, "bold")).pack(
            anchor="w", padx=10, pady=(7, 0),
        )
        self.status_label = tk.Label(self, textvariable=self.status, bg=self.background, fg="#BCD1DC",
                                     font=("Segoe UI", 8), justify="left", anchor="w", wraplength=170)
        self.status_label.pack(side="bottom", fill="x", padx=10, pady=(0, 7))
        self.canvas = tk.Canvas(self, bg=self.background, width=1, height=1, highlightthickness=0, takefocus=False)
        self.canvas.pack(fill="both", expand=True, padx=4)
        self.canvas.bind("<Configure>", lambda _event: self.draw())
        parent.bind("<Configure>", self.fit)

    def fit(self, event):
        self.place(relwidth=1, height=min(event.height, round(event.width * 0.53) + 52))
        self.status_label.configure(wraplength=max(1, event.width - 22))

    def update_map(self, payload, empty_status):
        present = [player["name"] for player in payload["players"] if player["point"] is not None]
        status = f"Positions for {', '.join(present)}" if present else empty_status
        if self.status.get() != status:
            self.status.set(status)
        if payload != self.payload:
            self.payload = payload
            self.draw()

    def draw(self):
        canvas = self.canvas
        canvas.delete("all")
        if self.payload is None or min(canvas.winfo_width(), canvas.winfo_height()) < 4:
            return
        width, length, net = (self.payload[key] for key in ("width", "length", "netY"))
        scale = min(canvas.winfo_width() / (length + 2), canvas.winfo_height() / (width + 2))
        x0 = (canvas.winfo_width() - length * scale) / 2
        y0 = (canvas.winfo_height() - width * scale) / 2

        def point(u, v):
            return x0 + u * scale, y0 + v * scale

        def court_line(u1, v1, u2, v2, color="#93AFBF", weight=1):
            canvas.create_line(*point(u1, v1), *point(u2, v2), fill=color, width=weight)

        canvas.create_rectangle(*point(0, 0), *point(length, width), fill="#1C3848", outline="#93AFBF")
        mid = length / 2
        for u in (0.76, mid - 1.98, mid + 1.98, length - 0.76):
            court_line(u, 0, u, width)
        for v in (0.46, width - 0.46):
            court_line(0, v, length, v)
        court_line(0, width / 2, mid - 1.98, width / 2)
        court_line(mid + 1.98, width / 2, length, width / 2)
        court_line(net, -0.3, net, width + 0.3, "#EFF8FE", 2)

        for index, player in enumerate(self.payload["players"]):
            color = player_color(player["id"], index)
            for trail in player["trails"]:
                if len(trail) >= 2:
                    pixels = [value for x, y in trail for value in point(y, width - x)]
                    canvas.create_line(*pixels, fill=color, width=2, capstyle="round", joinstyle="round", tags="trail")
            if player["point"] is not None:
                x, y = player["point"]
                cx, cy = point(y, width - x)
                radius = max(3, scale * 0.19)
                canvas.create_oval(cx - radius, cy - radius, cx + radius, cy + radius,
                                   fill=color, outline="#EFF8FE", width=1.5, tags="player")


class Viewer:
    def __init__(self, root):
        self.root = root
        self.root.title("SmartSmash R&D Viewer")
        self.root.geometry("1100x760")
        self.root.minsize(630, 440)
        self.root.protocol("WM_DELETE_WINDOW", self.close)

        self.capture = None
        self.path = None
        self.frame = None
        self.frame_image = None
        self.photo = None
        self.video_layout = None
        self.frame_count = 0
        self.fps = 30
        self.next_index = 0
        self.playing = False
        self.play_timer = None
        self.seek_timer = None
        self.render_timer = None
        self.frame_started = 0
        self.eof = False

        self.court_result = None
        self.court_aligner = None
        self.court_aligned_frame = None
        self.court_offset = None
        self.court_message = "Open a video to fit the court."
        self.court_token = 0
        self.replay_snapshot = None
        self.replay_error = None
        self.replay_cancel = None
        self.person_token = 0
        self.pending_person_frame = None
        self.person_error = None
        self.boxes = None
        self.player_labels = {}
        self.results = Queue()
        self.court_jobs = LatestJob(court_worker, self.results)
        self.person_jobs = LatestJob(person_worker, self.results)

        self.file_name = tk.StringVar(value="No video open")
        self.position = tk.StringVar(value="00:00.000")
        self.frame_number = tk.DoubleVar(value=0)
        self.show_court = tk.BooleanVar(value=True)
        self.show_people = tk.BooleanVar(value=True)
        self.file_message = tk.StringVar()
        self.court_status = tk.StringVar()
        self.person_status = tk.StringVar()
        self.replay_values = {key: tk.StringVar() for key in ("elapsed", "shots", "speed", "distances")}
        self.replay_note = tk.StringVar()
        self.build_controls()
        # Let the replay worker release its subprocess after the window closes.
        self.replay_jobs = LatestJob(replay_worker, self.results, daemon=False)
        self.update_status()
        self.poll_timer = self.root.after(16, self.poll_results)

    def build_controls(self):
        wrapper = ttk.Frame(self.root, padding=(18, 14))
        wrapper.pack(fill="both", expand=True)
        wrapper.columnconfigure(0, weight=1)
        wrapper.rowconfigure(3, weight=1)

        header = ttk.Frame(wrapper)
        header.grid(row=0, column=0, sticky="ew", pady=(0, 6))
        header.columnconfigure(0, weight=1)
        ttk.Label(header, text="SmartSmash R&D", font=("Segoe UI", 18, "bold")).grid(row=0, column=0, sticky="w")
        self.rerun_button = ttk.Button(header, text="Rerun analysis", command=self.analyze, state="disabled")
        self.rerun_button.grid(row=0, column=1, padx=(8, 8))
        ttk.Button(header, text="Open video…", command=self.pick_video).grid(row=0, column=2)
        ttk.Label(wrapper, textvariable=self.file_name, anchor="w").grid(row=1, column=0, sticky="ew", pady=(0, 10))

        metrics = ttk.Frame(wrapper)
        metrics.grid(row=2, column=0, sticky="ew", pady=(0, 8))
        for column, (key, title) in enumerate((
            ("elapsed", "Elapsed time"), ("shots", "Shots played"), ("speed", "Smash speed"),
            ("distances", "Player distances"),
        )):
            metrics.columnconfigure(column, weight=1, uniform="metric")
            ttk.Label(metrics, text=title).grid(row=0, column=column, sticky="w")
            ttk.Label(metrics, textvariable=self.replay_values[key], font=("Segoe UI", 11), justify="left").grid(
                row=1, column=column, sticky="nw", padx=(0, 8), pady=(2, 0),
            )
        metrics.columnconfigure(3, weight=2)
        metrics.rowconfigure(1, minsize=42)
        note = ttk.Label(metrics, textvariable=self.replay_note, wraplength=560, justify="left")
        note.grid(row=2, column=0, columnspan=4, sticky="w")
        metrics.bind("<Configure>", lambda event: note.configure(wraplength=max(1, event.width - 4)))

        stage = ttk.Frame(wrapper)
        stage.grid(row=3, column=0, sticky="nsew")
        stage.columnconfigure(0, weight=2, uniform="stage")
        stage.columnconfigure(1, weight=1, uniform="stage")
        stage.rowconfigure(0, weight=1)
        self.canvas = tk.Canvas(stage, bg="#0E1620", highlightthickness=0, takefocus=False, width=1, height=1)
        self.canvas.grid(row=0, column=0, sticky="nsew")
        self.canvas.bind("<Configure>", self.queue_render)
        sidebar = ttk.Frame(stage)
        sidebar.grid(row=0, column=1, sticky="nsew", padx=(12, 0))
        self.court_map = CourtMap(sidebar)

        controls = ttk.Frame(wrapper)
        controls.grid(row=4, column=0, sticky="ew", pady=(10, 8))
        controls.columnconfigure(3, weight=1)
        self.play_button = ttk.Button(controls, text="Play", width=8, command=self.toggle_play, state="disabled")
        self.play_button.grid(row=0, column=0, padx=(0, 6))
        self.back_button = ttk.Button(controls, text="Previous frame", command=lambda: self.step(-1), state="disabled")
        self.back_button.grid(row=0, column=1, padx=(0, 6))
        self.next_button = ttk.Button(controls, text="Next frame", command=lambda: self.step(1), state="disabled")
        self.next_button.grid(row=0, column=2, padx=(0, 12))
        self.timeline = ttk.Scale(controls, from_=0, to=1, variable=self.frame_number, command=self.schedule_seek, state="disabled")
        self.timeline.grid(row=0, column=3, sticky="ew")
        ttk.Label(controls, textvariable=self.position, font=("Consolas", 10), anchor="e").grid(row=0, column=4, padx=(12, 0))

        analysis = ttk.Frame(wrapper)
        analysis.grid(row=5, column=0, sticky="ew")
        ttk.Checkbutton(analysis, text="Court overlay", variable=self.show_court, command=self.change_court_visibility).grid(row=0, column=0, padx=(0, 22))
        ttk.Checkbutton(analysis, text="Person boxes", variable=self.show_people, command=self.change_person_visibility).grid(row=0, column=1, sticky="w")
        ttk.Label(analysis, textvariable=self.court_status, wraplength=540, anchor="w").grid(row=1, column=0, columnspan=2, sticky="w", pady=(5, 0))
        ttk.Label(analysis, textvariable=self.person_status, wraplength=540, anchor="w").grid(row=2, column=0, columnspan=2, sticky="w")
        ttk.Label(wrapper, textvariable=self.file_message, wraplength=540, foreground="#A23125").grid(row=6, column=0, sticky="w")

        self.root.bind("<Control-o>", lambda _: self.pick_video())
        self.root.bind("<Control-r>", lambda _: self.analyze())
        self.root.bind("<space>", lambda event: self.video_shortcut(event, self.toggle_play))
        self.root.bind("<Left>", lambda event: self.video_shortcut(event, lambda: self.step(-1)))
        self.root.bind("<Right>", lambda event: self.video_shortcut(event, lambda: self.step(1)))

    def video_shortcut(self, event, action):
        if event.widget.winfo_class() in {"TScale", "TButton", "TCheckbutton"}:
            return None
        action()
        return "break"

    def pick_video(self):
        self.pause()
        choice = filedialog.askopenfilename(
            parent=self.root,
            title="Open a local video",
            filetypes=[("Videos", "*.mp4 *.mov *.mkv *.avi *.m4v *.webm *.mts *.m2ts *.wmv"), ("All files", "*.*")],
        )
        if choice:
            self.open_video(Path(choice))

    def open_video(self, path):
        if not path.is_file():
            self.file_message.set(f"Cannot open {path.name}. Choose a local video file.")
            return False
        candidate = cv2.VideoCapture(str(path))
        if candidate.isOpened():
            candidate.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)
        ok, image = candidate.read() if candidate.isOpened() else (False, None)
        if not ok or image is None:
            candidate.release()
            self.file_message.set(f"Could not decode {path.name}. Try another video or an H.264 MP4 copy.")
            return False

        self.pause()
        self.cancel_seek()
        if self.capture is not None:
            self.capture.release()
        self.capture = candidate
        self.path = path.resolve()
        self.next_index = 1
        self.eof = False
        fps = candidate.get(cv2.CAP_PROP_FPS)
        self.fps = fps if math.isfinite(fps) and fps > 0 else 30
        count = candidate.get(cv2.CAP_PROP_FRAME_COUNT)
        self.frame_count = int(count) if math.isfinite(count) and count > 0 else 0
        self.timeline.configure(to=max(1, self.frame_count - 1), state="normal" if self.frame_count > 1 else "disabled")
        for button in (self.play_button, self.back_button, self.next_button, self.rerun_button):
            button.configure(state="normal")
        self.file_message.set("")
        self.file_name.set(path.name)
        self.analyze(Frame(0, self.read_time(0), image))
        return True

    def analyze(self, opening_frame=None):
        if self.path is None:
            return
        self.court_token += 1
        self.court_result = None
        self.court_aligner = None
        self.court_aligned_frame = None
        self.court_offset = None
        self.court_message = "Fitting the court…"
        self.cancel_replay()
        self.replay_snapshot = None
        self.replay_error = None
        self.court_jobs.submit((self.court_token, self.path))
        self.cancel_person()
        self.boxes = None
        self.person_error = None
        if opening_frame is not None:
            self.present(opening_frame, None)
        self.request_person(self.frame)
        if opening_frame is None:
            self.update_status()
            self.render()
        self.schedule_play()

    def cancel_replay(self):
        if self.replay_cancel is not None:
            self.replay_cancel.set()
            self.replay_cancel = None
        self.replay_jobs.clear()

    def cancel_person(self):
        self.person_token += 1
        self.pending_person_frame = None
        self.person_jobs.clear()

    def request_person(self, frame):
        if self.show_people.get() and self.person_error is None:
            self.person_token += 1
            self.pending_person_frame = frame
            self.person_jobs.submit((self.person_token, frame.bgr))

    def change_court_visibility(self):
        self.update_status()
        self.render()

    def change_person_visibility(self):
        self.cancel_person()
        self.boxes = None
        if self.frame is not None:
            self.request_person(self.frame)
        self.update_status()
        self.render()
        self.schedule_play()

    def poll_results(self):
        replay_updated = False
        while True:
            try:
                kind, token, result, error = self.results.get_nowait()
            except Empty:
                break
            if kind == "court" and token == self.court_token:
                self.court_result = result
                if error is not None:
                    self.court_message = error
                    self.replay_error = "Replay metrics need a fitted court."
                elif result["status"] == "detected":
                    alignment = result.get("alignment")
                    if alignment is not None:
                        self.court_aligner = CourtFrameAligner(alignment)
                    fit_label = "Frame-aligned fit" if self.court_aligner is not None else "Fixed fit"
                    self.court_message = f"{fit_label} · {result['fitMs']:.0f} ms"
                    if result.get("net"):
                        self.court_message += " · Net estimated" if result.get("netEstimated") else " · Net detected"
                    self.replay_cancel = Event()
                    self.replay_jobs.submit((token, self.path, result, self.frame_count, self.replay_cancel))
                else:
                    reason = result.get("reason", "insufficient evidence").replace("-", " ")
                    self.court_message = f"Unavailable · {reason}"
                    self.replay_error = "Replay metrics need a fitted court."
                self.update_status()
                self.render()
            elif kind == "replay" and token == self.court_token:
                if error is not None:
                    self.replay_error = error
                else:
                    self.replay_snapshot = result
                replay_updated = True
            elif kind == "people" and token == self.person_token and self.pending_person_frame is not None:
                frame = self.pending_person_frame
                self.pending_person_frame = None
                self.person_error = error
                self.present(frame, result)
                self.schedule_play()
        if replay_updated:
            previous_labels = self.player_labels
            self.update_replay_metrics()
            if self.player_labels != previous_labels:
                self.update_person_status()
                self.render_person_overlay()
        self.poll_timer = self.root.after(16, self.poll_results)

    def read_time(self, frame_index):
        value = self.capture.get(cv2.CAP_PROP_POS_MSEC)
        if math.isfinite(value) and (value > 0 or frame_index == 0 and value == 0):
            return value
        return frame_index * 1000 / self.fps

    def decode(self, index):
        if index != self.next_index and not self.capture.set(cv2.CAP_PROP_POS_FRAMES, index):
            return None
        ok, bgr = self.capture.read()
        if not ok or bgr is None:
            self.next_index = -1
            return None
        reported_position = self.capture.get(cv2.CAP_PROP_POS_FRAMES)
        if math.isfinite(reported_position) and reported_position >= 1:
            index = round(reported_position) - 1
        self.next_index = index + 1
        return Frame(index, self.read_time(index), bgr)

    def present(self, frame, boxes):
        if frame is not self.frame:
            self.frame_image = Image.fromarray(cv2.cvtColor(frame.bgr, cv2.COLOR_BGR2RGB))
        self.frame = frame
        self.boxes = boxes
        self.frame_number.set(frame.index)
        self.position.set(f"{format_time(frame.time_ms)}   ·   Frame {frame.index + 1:,}")
        self.update_status()
        self.render()

    def update_status(self):
        self.court_status.set(f"Court · {self.court_message}" if self.show_court.get() else "Court · Overlay hidden")
        self.update_replay_metrics()
        self.update_person_status()

    def update_person_status(self):
        if not self.show_people.get():
            status = "Overlay hidden"
        elif self.person_error is not None:
            status = self.person_error
        elif self.frame is None:
            status = "Open a video to detect people."
        elif self.boxes is None:
            status = "Analyzing frame…"
        else:
            status = f"{len(self.boxes)} detected on this frame"
            if self.player_labels:
                names = ", ".join(match["name"] for match in self.player_labels.values())
                status += f" · {names} labeled"
            if self.playing:
                status += " · Playback follows analyzed frames"
        self.person_status.set(f"Person boxes · {status}")

    def update_replay_metrics(self):
        metrics = replay_metrics_at(self.replay_snapshot, self.frame.index if self.frame is not None else 0)
        court = self.court_result
        self.player_labels = {}
        if (self.show_people.get() and self.boxes and self.frame_image is not None and metrics["courtMap"]["players"]
                and court and court["status"] == "detected" and self.frame_image.size == (court["width"], court["height"])):
            self.player_labels = player_box_labels(self.boxes, metrics, self.court_frame_offset())
        if self.frame is None or (self.replay_error is not None and self.replay_snapshot is None):
            value = "—" if self.frame is None else "Unavailable"
            for variable in self.replay_values.values():
                variable.set(value)
            self.replay_note.set(self.replay_error or "Open a video to analyze its replay.")
            self.court_map.update_map(metrics["courtMap"], "No video open" if self.frame is None else "Player positions unavailable")
            return

        for key in ("elapsed", "shots", "speed"):
            value = metrics[key]
            if self.replay_error and value == "Analyzing…":
                value = "Unavailable"
            self.replay_values[key].set(value)
        distances = "\n".join(f"{name} · {value}" for name, value in metrics["distances"])
        distance_status = metrics.get("distanceStatus", "Unavailable") if not self.replay_error else "Unavailable"
        self.replay_values["distances"].set(distances or distance_status)
        self.replay_note.set(" ".join(filter(None, (metrics["note"], self.replay_error))))
        map_status = "No player positions at this frame" if distance_status == "Unavailable" else distance_status
        self.court_map.update_map(metrics["courtMap"], map_status)

    def queue_render(self, _event):
        if self.render_timer is None:
            self.render_timer = self.root.after_idle(self.render_after_resize)

    def render_after_resize(self):
        self.render_timer = None
        self.render()

    def court_frame_offset(self):
        if self.court_aligner is None:
            return (0, 0)
        if self.court_aligned_frame is not self.frame:
            self.court_offset = self.court_aligner.offset(self.frame.bgr)
            self.court_aligned_frame = self.frame
        return self.court_offset

    def render(self):
        canvas = self.canvas
        canvas.delete("all")
        self.video_layout = None
        view_width = canvas.winfo_width()
        view_height = canvas.winfo_height()
        if self.frame_image is None:
            canvas.create_text(view_width / 2, view_height / 2, text="Open a local video to start", fill="#D9E5EF", font=("Segoe UI", 14))
            return
        width, height = self.frame_image.size
        scale = min(view_width / width, view_height / height)
        fit_width = max(1, round(width * scale))
        fit_height = max(1, round(height * scale))
        x0 = (view_width - fit_width) / 2
        y0 = (view_height - fit_height) / 2
        self.video_layout = (x0, y0, fit_width, fit_width / width, fit_height / height)
        if (fit_width, fit_height) != (width, height):
            displayed = self.frame_image.resize((fit_width, fit_height), Image.Resampling.BILINEAR)
        else:
            displayed = self.frame_image
        self.photo = ImageTk.PhotoImage(displayed, master=canvas)
        canvas.create_image(x0, y0, image=self.photo, anchor="nw")

        court = self.court_result
        if self.show_court.get() and court and court["status"] == "detected":
            if not math.isclose(court["width"] / court["height"], width / height, rel_tol=0.02):
                self.court_status.set("Court · Overlay unavailable for this frame geometry")
            elif (offset := self.court_frame_offset()) is None:
                self.court_status.set("Court · Insufficient line evidence in this frame")
            else:
                court_x = x0 + offset[0] * fit_width / width
                court_y = y0 + offset[1] * fit_height / height
                court_scale_x = fit_width / court["width"]
                court_scale_y = fit_height / court["height"]

                def overlay_coordinates(points):
                    return [value for x, y in points for value in (
                        court_x + x * court_scale_x, court_y + y * court_scale_y,
                    )]

                for line in court["lines"]:
                    coordinates = overlay_coordinates(line)
                    canvas.create_line(*coordinates, fill="#103436", width=4)
                    canvas.create_line(*coordinates, fill="#62F1D9", width=2)
                if net := court.get("net"):
                    coordinates = overlay_coordinates(net)
                    dash = (6, 4) if court.get("netEstimated") else ()
                    canvas.create_line(*coordinates, fill="#34251A", width=5, dash=dash, tags="net-overlay")
                    canvas.create_line(*coordinates, fill="#FFB361", width=2, dash=dash, tags="net-overlay")
        self.render_person_overlay()

    def render_person_overlay(self):
        canvas = self.canvas
        canvas.delete("person-overlay")
        if not self.show_people.get() or not self.boxes or self.video_layout is None:
            return

        x0, y0, fit_width, scale_x, scale_y = self.video_layout
        badges = []
        for index, (left, top, right, bottom, score) in enumerate(self.boxes):
            a, b = x0 + left * scale_x, y0 + top * scale_y
            c, d = x0 + right * scale_x, y0 + bottom * scale_y
            match = self.player_labels.get(index)
            color = player_color(match["id"]) if match else "#FFCD56"
            canvas.create_rectangle(a, b, c, d, outline="#131621", width=4, tags="person-overlay")
            canvas.create_rectangle(a, b, c, d, outline=color, width=2, tags="person-overlay")
            text = f"{match['name']} · {score:.0%}" if match else f"{score:.0%}"
            badges.append((match is not None, a, b, color, text))

        placed = []
        for matched, left, top, color, text in sorted(badges, key=lambda badge: not badge[0]):
            tags = ("person-overlay", "player-badge") if matched else ("person-overlay",)
            label = canvas.create_text(left + 5, max(2, top - 18), text=text,
                                       anchor="nw", fill="#131621", font=("Segoe UI", 9, "bold"), tags=tags)
            bounds = canvas.bbox(label)
            shift = min(0, x0 + fit_width - bounds[2] - 3)
            shift = max(shift, x0 - bounds[0] + 3)
            if shift:
                canvas.move(label, shift, 0)
                bounds = canvas.bbox(label)
            badge_left, badge_top, badge_right, badge_bottom = (
                bounds[0] - 3, bounds[1] - 1, bounds[2] + 3, bounds[3] + 1,
            )
            height = badge_bottom - badge_top
            neighbors = [(y1, y2) for x1, y1, x2, y2 in placed if x1 < badge_right and badge_left < x2]
            candidates = {badge_top}
            for other_top, other_bottom in neighbors:
                candidates.update((other_top - height - 2, other_bottom + 2))
            for candidate in sorted(candidates, key=lambda y: (y > badge_top, abs(y - badge_top))):
                if 0 <= candidate <= canvas.winfo_height() - height and all(
                    candidate + height <= y1 - 2 or candidate >= y2 + 2 for y1, y2 in neighbors
                ):
                    canvas.move(label, 0, candidate - badge_top)
                    badge_top, badge_bottom = candidate, candidate + height
                    break
            placed.append((badge_left, badge_top, badge_right, badge_bottom))
            tag = canvas.create_rectangle(badge_left, badge_top, badge_right, badge_bottom,
                                          fill=color, outline="", tags=tags)
            canvas.tag_lower(tag, label)
        canvas.tag_raise("player-badge")

    def cancel_seek(self):
        if self.seek_timer is not None:
            self.root.after_cancel(self.seek_timer)
            self.seek_timer = None

    def schedule_seek(self, value):
        self.pause()
        self.cancel_seek()
        self.seek_timer = self.root.after(50, self.seek, round(float(value)))

    def seek(self, index):
        self.cancel_seek()
        if self.capture is None:
            return
        index = max(0, index)
        if self.frame_count:
            index = min(index, self.frame_count - 1)
        if self.frame is not None and index == self.frame.index:
            return
        self.cancel_person()
        frame = self.decode(index)
        if frame is None:
            self.file_message.set(f"Could not read frame {index + 1:,}.")
            self.frame_number.set(self.frame.index)
            if self.boxes is None:
                self.request_person(self.frame)
            return
        self.eof = False
        self.file_message.set("")
        self.request_person(frame)
        self.present(frame, None)

    def step(self, delta):
        if self.frame is not None:
            self.pause()
            self.seek(self.frame.index + delta)

    def toggle_play(self):
        if self.frame is None:
            return
        if self.playing:
            self.pause()
            return
        if self.eof or self.frame_count and self.frame.index >= self.frame_count - 1:
            self.seek(0)
        self.playing = True
        self.play_button.configure(text="Pause")
        self.file_message.set("")
        self.frame_started = monotonic()
        self.update_status()
        self.schedule_play()

    def schedule_play(self):
        if self.playing and self.play_timer is None and self.pending_person_frame is None:
            wait = max(1, round((self.frame_started + 1 / self.fps - monotonic()) * 1000))
            self.play_timer = self.root.after(wait, self.advance)

    def advance(self):
        self.play_timer = None
        if not self.playing or self.pending_person_frame is not None:
            return
        index = self.frame.index + 1
        if self.frame_count and index >= self.frame_count:
            self.eof = True
            self.pause()
            return
        self.frame_started = monotonic()
        frame = self.decode(index)
        if frame is None:
            self.eof = True
            self.pause()
            if self.frame_count:
                self.file_message.set(f"Playback stopped at frame {self.frame.index + 1:,}.")
            return
        self.request_person(frame)
        if self.pending_person_frame is None:
            self.present(frame, None)
            self.schedule_play()

    def pause(self):
        if self.play_timer is not None:
            self.root.after_cancel(self.play_timer)
            self.play_timer = None
        if self.pending_person_frame is not None and self.pending_person_frame is not self.frame:
            self.cancel_person()
        self.playing = False
        self.play_button.configure(text="Play")
        self.update_status()

    def close(self):
        self.pause()
        self.cancel_seek()
        self.root.after_cancel(self.poll_timer)
        if self.render_timer is not None:
            self.root.after_cancel(self.render_timer)
        self.cancel_replay()
        self.replay_jobs.close()
        self.court_jobs.close()
        self.person_jobs.close()
        if self.capture is not None:
            self.capture.release()
        self.root.destroy()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", nargs="?", type=Path, help="Path to a local video")
    args = parser.parse_args()
    root = tk.Tk()
    viewer = Viewer(root)
    if args.video is not None:
        root.after_idle(viewer.open_video, args.video)
    try:
        root.mainloop()
    finally:
        viewer.cancel_replay()
        viewer.replay_jobs.close()


if __name__ == "__main__":
    main()
