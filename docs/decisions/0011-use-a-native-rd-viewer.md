# Use a native R&D viewer

The R&D workflow runs in a Windows desktop window so an algorithm change can be inspected on a local recording without an app build. Keep the launcher under `scripts/rd` and Python dependencies in a local virtual environment. The feature uses the existing TypeScript court fitter and the verified EfficientDet model through local adapters.

The desktop decoder and the browser decode and resize samples independently. Real recordings can produce different court results. The native viewer displays the fixed court fit and full-frame person detections for algorithm inspection. The web and Android review workflows continue to own their tracking, replay qualification and metrics.
