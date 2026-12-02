# 0007. Derive analysis inputs from the recording

## Context

The measurement prototype uses manual geometry, contact marks and a timing fixture to test the physical speed calculation. The intended player workflow starts with an original camera video. Camera placement can vary across recordings, and ordinary files provide presentation timestamps with varying evidence of exposure timing.

## Decision

The player selects one recording and SmartSmash derives all analysis inputs automatically. Each metric requires independent evidence appropriate to its geometry and time domain. For floor analysis, infer a homography from visible court markings and work in the recording’s presentation timeline. Physical shuttle speed requires automatically established capture timing and flight geometry. If evidence is missing or ambiguous, surface an unavailable result. Manual annotation and timing fixtures support algorithm development and evaluation.

## Consequences

The first release slice uses local AVC files and fixed rear views. Validation expands supported placements, sources and metrics over time. The distinction between presentation time and capture time remains part of the media contract. [Product goals](../../GOALS.md) · [Automatic analysis plan](../plans/automatic-court-analysis.md)
