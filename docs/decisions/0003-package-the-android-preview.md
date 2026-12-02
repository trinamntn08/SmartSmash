# 0003. Package the Android preview

The preview now uses the system picker to open local recordings and decodes them through WebCodecs. The bundled demo decision below describes the original preview. [Current preview setup](../../DEVELOPMENT.md#browser-and-android-previews)

## Context

The owner needs a browser preview and an installable test APK while the Pixel 6 capture route is being qualified. Both previews should open the same exercise without requiring the owner to copy fixture files.

## Decision

Build the same reviewer for both platforms and expose the synthetic recording through one demo button. The Android host serves assets bundled in a debug-signed APK from a local HTTPS origin with WebViewAssetLoader. Android file selection and explicit review export use the system pickers. The package declares no internet permission. [Android in-app content guidance](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)

Desktop Chrome opens the bundled AVC with the existing WebCodecs adapter. The Android demo uses the FFmpeg-decoded PNGs from that exact recording, with the same source hash, sample IDs, capture mapping, and geometry. The image manifest links the source hash to a SHA-256 value for each image. This lets the Android demo run independently of handset AVC decoding.

## Consequences

The APK exercises the synthetic review workflow offline. Device installation and native system pickers still require an Android test. The Pixel 6 camera and original-file measurement route still depend on the timing trial in the [first measurement plan](../plans/first-measurement.md).
