# 0004. Estimate player movement on the court floor

## Context

Rally review needs player positions in meters from a fixed camera. The standard doubles court is 13.40 m long and 6.10 m wide. [BWF Laws of Badminton, diagram A](https://www.badminton.no/contentassets/c0b5fd676d9a4a10bd7a14c673a7bad0/section-4.1---laws-of-badminton---26-april-2025-v5.0-1--1.pdf#page=2)

Pixel distances vary with perspective. The four outer court corners supply the correspondences needed to map image positions onto the court floor. The smash review uses a separate target in the vertical flight plane.

## Decision

Mark the four intersections of the outer doubles sidelines and back boundaries in perimeter order on one frame. Fit the existing homography to the standard court rectangle. Use the nearest baseline as the court origin so the minimap and video annotations share an orientation. The same floor markings can calibrate footage of singles play.

Start with editable manual contacts and player foot positions in one rally. Use a continuous verified capture segment for the clock. Associate a marked contact with a quality-checked smash measurement by its first contact or departure frame.

Interpolate in meters between adjacent visible marks separated by at most 500 ms of capture time. Split a track at a marked occlusion or longer gap. Accumulate the length of the observed path and show what fraction of the elapsed rally it covers. The 500 ms cutoff is provisional. Use denser marks at changes in direction and review it against representative footage before adding automatic tracking.

## Consequences

The distance estimates describe the marked floor path. A change of camera position, framing, or zoom during capture requires a new calibration. Occlusion and sparse marks reduce coverage. Measure shuttle speed through the existing [smash measurement contract](0001-first-smash-metric.md).
