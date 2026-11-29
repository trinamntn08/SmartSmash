import { useEffect, useMemo, useRef, useState } from 'react';
import demoFixture from '../../tests/fixtures/browser-v1.json';
import type { ReviewMedia } from '../media/contracts';
import { SCHEMA_VERSION } from '../measurement/contracts';
import type { Calibration, CorkMark, Point } from '../measurement/contracts';
import { calibrate, checkFraming } from '../measurement/geometry';
import { rankShots } from '../measurement/ranking';
import { evaluateShot } from '../measurement/shot';
import {
  calibrationInput, contactRange, corners, createShot, editShot, emptyCalibration, endLandmarks, replaceMark,
  shotCandidate, shotName,
} from './model';
import type { CalibrationDraft, CalibrationSlot, Phase, Placement, ShotDraft, ShotSlot } from './model';
import { useSmashPlayback } from './useSmashPlayback';

declare global {
  interface Window {
    SmartSmashHost?: { postMessage(message: string): void };
  }
}

export function useSmashReview(media: ReviewMedia | null) {
  const exportUrl = useRef<string | null>(null);
  const calibrationRevision = useRef(0);
  const nextShot = useRef(1);
  const [phase, setPhase] = useState<Phase>('calibration');
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [draft, setDraft] = useState<CalibrationDraft>(emptyCalibration);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [shots, setShots] = useState<ShotDraft[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [radius, setRadius] = useState('1');
  const [calibrationIssue, setCalibrationIssue] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const frames = media?.index.frames;
  const reviews = useMemo(() => {
    if (media?.timeline !== 'capture' || !calibration) return [];
    return shots.map((shot) => evaluateShot(shotCandidate(shot, calibration, draft.points), media.index, calibration));
  }, [media, calibration, shots, draft.points]);
  const rank = useMemo(() => rankShots(reviews), [reviews]);
  const winningMeasurement = reviews.find(({ candidate }) => candidate.id === rank.winnerId)?.measurement;
  const selected = shots.find(({ candidate }) => candidate.id === selectedId);
  const selectedReview = reviews.find(({ candidate }) => candidate.id === selectedId);
  const {
    position, frame, positions, readyFrame, playing, setReadyFrame, setPlaying, navigate, navigateTo,
    frameLabel, rewindReplay, toggleReplay, resetPlayback,
  } = useSmashPlayback(frames, rank.replay);
  const selectedMark = selected?.candidate.marks.find(({ frameId }) => frameId === frame?.id);

  useEffect(() => () => {
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
  }, []);

  function resetSmashReview(demo: boolean) {
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
    exportUrl.current = null;
    calibrationRevision.current = 0;
    nextShot.current = 1;
    setDraft(demo ? {
      ...emptyCalibration,
      width: String(demoFixture.target.widthM),
      height: String(demoFixture.target.heightM),
      checkLength: String(demoFixture.target.checkLengthM),
    } : emptyCalibration);
    setCalibration(null);
    setShots([]);
    setSelectedId(null);
    setPhase('calibration');
    resetPlayback();
    setPlacement(null);
    setRadius('1');
    setCalibrationIssue(null);
    setReviewNotice(null);
  }

  function openPhase(next: Phase) {
    if (phase === next) return;
    if (next === 'calibration') editCalibration();
    if (next === 'shots') backToReview();
    if (next === 'result') finishReview();
  }

  function editCalibrationDraft(patch: Partial<CalibrationDraft>) {
    setDraft({ ...draft, ...patch });
    setCalibrationIssue(null);
  }

  function selectCalibrationSlot(slot: CalibrationSlot) {
    setPlacement(slot);
    if (slot === 'End landmark 1' || slot === 'End landmark 2') {
      if (frames) navigate(frames.length - 1);
    } else {
      navigateTo(draft.targetFrameId);
    }
  }

  function selectShotSlot(slot: ShotSlot) {
    setPlacement(slot);
    if (slot !== 'Mark cork' && selected) navigateTo(selected.candidate.navigationFrameId);
  }

  function placePoint(point: Point) {
    if (!frame || !frames || readyFrame !== frame.id || !placement) return;
    if (phase === 'calibration' && placement !== 'Mark cork' &&
        placement !== 'Shot landmark 1' && placement !== 'Shot landmark 2') {
      const isEnd = placement === 'End landmark 1' || placement === 'End landmark 2';
      if ((isEnd && position !== frames.length - 1) ||
          (!isEnd && draft.targetFrameId !== null && frame.id !== draft.targetFrameId)) {
        setCalibrationIssue(isEnd ? 'Mark these landmarks on the final frame.' : 'Return to your target frame to place this mark.');
        return;
      }
      setDraft({
        ...draft, targetFrameId: draft.targetFrameId ?? (isEnd ? null : frame.id),
        points: { ...draft.points, [placement]: point },
      });
      setCalibrationIssue(null);
      return;
    }
    if (phase !== 'shots' || !selected) return;
    if (placement === 'Shot landmark 1' || placement === 'Shot landmark 2') {
      if (frame.id !== selected.candidate.navigationFrameId) {
        setReviewNotice('Return to the candidate frame to check these landmarks.');
        return;
      }
      saveShot(editShot(selected, { landmarks: { ...selected.landmarks, [placement]: point } }));
    } else if (placement === 'Mark cork') {
      if (frame.captureUs === null || frame.exposure !== 'distinct') {
        setReviewNotice('Choose a distinct frame with verified capture time before marking the cork.');
        return;
      }
      const radiusPx = Number(radius);
      if (!Number.isFinite(radiusPx) || radiusPx < 1) {
        setReviewNotice('Enter a mark uncertainty of at least one source pixel.');
        return;
      }
      const marks = replaceMark(selected.candidate.marks, { frameId: frame.id, pointPx: point, radiusPx, status: 'usable' });
      saveShot(editShot(selected, {}, { marks }));
    }
  }

  function resetTarget() {
    setDraft({
      ...draft, targetFrameId: null,
      points: { 'End landmark 1': draft.points['End landmark 1'], 'End landmark 2': draft.points['End landmark 2'] },
    });
    setCalibrationIssue(null);
    setPlacement(corners[0]);
  }

  function confirmCalibration() {
    if (media?.timeline !== 'capture') return;
    const revision = calibrationRevision.current + 1;
    const input = calibrationInput(draft, media, revision);
    if (!input) {
      setCalibrationIssue('Place all ten points, then enter the measured width, height, and check length.');
      return;
    }
    const outcome = calibrate(input);
    if (!outcome.ok) {
      setCalibrationIssue(outcome.issue.message);
      return;
    }
    const endIssue = checkFraming(outcome.value, {
      framingId: media.framingId,
      nearShotPx: outcome.value.input.landmarksPx,
      endPx: [draft.points['End landmark 1']!, draft.points['End landmark 2']!],
    });
    if (endIssue) {
      setCalibrationIssue(endIssue.message);
      return;
    }
    calibrationRevision.current = revision;
    setCalibration(outcome.value);
    setShots((previous) => previous.map((shot) => shot.candidate.reviewState === 'skipped'
      ? { ...shot, candidate: { ...shot.candidate, revision: shot.candidate.revision + 1, calibrationRevision: revision } }
      : editShot(shot, {}, { calibrationRevision: revision })));
    setCalibrationIssue(null);
    setPlacement(selectedId ? 'Mark cork' : null);
    setPhase('shots');
  }

  function editCalibration() {
    setPlaying(false);
    setCalibration(null);
    setPlacement(null);
    setPhase('calibration');
    navigateTo(draft.targetFrameId);
  }

  function openShot(id: string) {
    const shot = shots.find(({ candidate }) => candidate.id === id);
    if (!shot) return;
    setReviewNotice(null);
    setSelectedId(id);
    setPlacement('Mark cork');
    setPhase('shots');
    navigateTo(shot.candidate.navigationFrameId);
  }

  function addShot() {
    if (!frame || !frames || !calibration) return;
    const duplicate = shots.find((shot) => {
      if (shot.candidate.navigationFrameId === frame.id) return true;
      const range = contactRange(shot, frames, positions);
      return range && position >= range.before && position <= range.after;
    });
    if (duplicate) {
      openShot(duplicate.candidate.id);
      setReviewNotice(`This strike is already listed as ${shotName(duplicate.candidate.id)}.`);
      return;
    }
    if (readyFrame !== frame.id || frame.captureUs === null || frame.exposure !== 'distinct') {
      setReviewNotice('Choose a decoded frame with verified capture time near the strike.');
      return;
    }
    const shot = createShot(nextShot.current++, frame, calibration);
    setShots([...shots, shot]);
    setSelectedId(shot.candidate.id);
    setPlacement('Mark cork');
    setReviewNotice(null);
  }

  function saveShot(shot: ShotDraft) {
    setReviewNotice(null);
    setShots((previous) => previous.map((entry) => entry.candidate.id === shot.candidate.id ? shot : entry));
  }

  function markImpact(side: 'beforeId' | 'afterId') {
    if (!selected || !frame || readyFrame !== frame.id || frame.captureUs === null || frame.exposure !== 'distinct') {
      setReviewNotice('Choose a distinct decoded frame with verified capture time for the impact bracket.');
      return;
    }
    saveShot(editShot(selected, { [side]: frame.id }));
  }

  function evaluateSelected() {
    if (!selected || hasDuplicateContact(selected)) return;
    saveShot({
      ...selected,
      candidate: {
        ...selected.candidate, revision: selected.candidate.revision + 1,
        reviewState: 'reviewed', skipReason: undefined,
      },
    });
  }

  function hasDuplicateContact(selected: ShotDraft): boolean {
    if (!frames) return false;
    const range = contactRange(selected, frames, positions);
    if (!range) return false;
    const duplicate = shots.find((shot) => {
      if (shot.candidate.id === selected.candidate.id) return false;
      const other = contactRange(shot, frames, positions);
      return other && other.segment === range.segment &&
        Math.max(range.before, other.before) < Math.min(range.after, other.after);
    });
    if (!duplicate) return false;
    setReviewNotice(`This strike is also listed as ${shotName(duplicate.candidate.id)}. Correct the bracket or remove the duplicate shot.`);
    return true;
  }

  function skipSelected(reason: string) {
    if (!selected || hasDuplicateContact(selected)) return;
    saveShot({
      ...selected,
      candidate: {
        ...selected.candidate, revision: selected.candidate.revision + 1,
        reviewState: 'skipped', skipReason: reason.trim() || undefined,
      },
    });
  }

  function removeSelected() {
    if (selected?.candidate.reviewState !== 'unfinished') return;
    setShots((previous) => previous.filter(({ candidate }) => candidate.id !== selected.candidate.id));
    setSelectedId(null);
    setPlacement(null);
    setReviewNotice(null);
  }

  function finishReview() {
    if (!calibration || !rank.reviewedCount || rank.unfinishedCount) return;
    setPlacement(null);
    setPlaying(false);
    setPhase('result');
    rewindReplay();
  }

  function backToReview() {
    setPlaying(false);
    if (selectedId) openShot(selectedId);
    else setPhase('shots');
  }

  function editSelected(patch: Partial<ShotDraft>, candidatePatch?: Partial<ShotDraft['candidate']>) {
    if (selected) saveShot(editShot(selected, patch, candidatePatch));
  }

  function setMarkStatus(status: CorkMark['status'], reason: string) {
    if (!selected || !selectedMark) return;
    const marks = replaceMark(selected.candidate.marks, {
      ...selectedMark, status, reason: status === 'usable' ? undefined : reason.trim(),
    });
    editSelected({}, { marks });
  }

  function removeMark() {
    if (!selected || !frame) return;
    const marks = selected.candidate.marks.filter(({ frameId }) => frameId !== frame.id);
    editSelected({}, { marks });
  }

  function exportReview() {
    if (media?.timeline !== 'capture' || !calibration || phase !== 'result') return;
    const data = {
      schemaVersion: SCHEMA_VERSION,
      source: {
        ...media.index.clip, byteLength: media.byteLength, codec: media.codec,
        framingId: media.framingId, geometry: media.geometry, timeBase: media.index.timeBase,
        captureMap: media.index.map, frames: media.index.frames,
      },
      calibration, endLandmarks: {
        frameId: media.index.frames.at(-1)?.id,
        pointsPx: endLandmarks.map((slot) => draft.points[slot]),
      },
      reviews, result: rank,
    };
    const json = JSON.stringify(data, null, 2);
    const host = window.SmartSmashHost;
    if (typeof host?.postMessage === 'function') {
      host.postMessage(json);
      return;
    }
    if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    exportUrl.current = url;
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smartsmash-review.json';
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      if (exportUrl.current === url) exportUrl.current = null;
    }, 0);
  }

  return {
    phase, draft, calibration, calibrationIssue, placement, shots, selected, selectedId, selectedMark,
    selectedReview, reviewNotice, radius, reviews, rank, winningMeasurement, position, frame, playing,
    resetSmashReview, openPhase, selectCalibrationSlot, editCalibrationDraft, resetTarget, confirmCalibration,
    editCalibration, selectShotSlot, openShot, addShot, placePoint, editSelected, markImpact, setRadius,
    setMarkStatus, removeMark, evaluateSelected, skipSelected, removeSelected,
    setReadyFrame, setPlaying, navigate, frameLabel, finishReview, backToReview, toggleReplay, exportReview,
  };
}
