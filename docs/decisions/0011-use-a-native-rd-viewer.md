# 0011. Use a native R&D viewer

The R&D workflow runs in a Windows desktop window so an algorithm change can be inspected on a local recording without an app build. Keep the launcher under `scripts/rd` and Python dependencies in a local virtual environment. The feature uses the existing TypeScript court fitter and the verified EfficientDet model through local adapters.

The desktop decoder and the browser decode and resize samples independently. Real recordings can produce different court results. For AVC MP4, the native adapter seeks to the selected presentation timestamps and falls back to sequential decoding when a seek cannot produce the requested frame. The native viewer displays the fitted court, applies a bounded translation from the shared alignment probes when available, and shows full-frame person detections for algorithm inspection.

Native replay metrics use the app's TypeScript workers in a local headless Chrome session. The session receives the fitted native court and checks the video frame count and geometry against the native decoder. This keeps the browser workers, qualified speed rules, and native playback independent of the production web build. The native surface can show clearly marked experimental contact counts for R&D inspection. The loopback server and Chrome session follow the lifetime of the current analysis job.
