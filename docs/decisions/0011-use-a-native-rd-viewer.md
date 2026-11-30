# Use a native R&D viewer

The R&D workflow runs in a Windows desktop window so an algorithm change can be inspected on a local recording without an app build. Keep the launcher under `scripts/rd` and Python dependencies in a local virtual environment. The feature uses the existing TypeScript court fitter and the verified EfficientDet model through local adapters.

The desktop decoder and the browser decode and resize samples independently. Real recordings can produce different court results. For AVC MP4, the native adapter seeks to the selected presentation timestamps and falls back to sequential decoding when a seek cannot produce the requested frame. The native viewer displays the fitted court, applies a bounded translation from the shared alignment probes when available, and shows full-frame person detections for algorithm inspection. The web and Android review workflows continue to own their tracking, replay qualification and metrics.
