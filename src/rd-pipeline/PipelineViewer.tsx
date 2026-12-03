import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FlowRun } from '../analysis/badminton';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import type { PresentationReviewMedia } from '../media/contracts';
import { stepLabel } from './step-labels';
import { DetectionOverlay, NetOverlay, ShuttleOverlay } from '../review/AnalysisFlowWorkspace';
import { FrameViewer } from '../review/FrameViewer';
import { PipelineResults } from './PipelineResults';
import { frameMap, playersAt, useBranchArtifacts } from './branch-artifacts';
import { useRecordingPlayback } from '../review/useRecordingPlayback';

export function PipelineViewer({ media, run, selected, visible, resultsHost, resultNode }: {
  readonly media: PresentationReviewMedia;
  readonly run: FlowRun | null;
  readonly selected: string | null;
  readonly visible: boolean;
  readonly resultsHost: HTMLElement | null;
  readonly resultNode: string | null;
}) {
  const [position, setPosition] = useState(0);
  const { value, schema: selectedSchema, detectorId, trackerId, branchNote } = useBranchArtifacts(run, selected, true);
  const court = value('court-fit@1') ?? null;
  const net = value('net-evidence@1');
  const alignment = value('frame-evidence@1');
  const playerTracks = value('player-tracks@1');
  const tracked = playerTracks?.result;
  const detectorOutput = value('player-detections@1');
  const candidateOutput = value('shuttle-candidates@1');
  const contactCandidates = value('contact-candidates@1');
  const trackOutput = value('shuttle-tracks@1');
  const framePlan = value('frame-plan@1');
  const { width, height } = media.geometry;
  const { frames } = media.index;
  const selectedNode = run?.graph.nodes.find(({ id }) => id === selected);
  const selectedReport = run?.nodes.find(({ id }) => id === selected);
  const detectorReport = run?.nodes.find(({ id }) => id === detectorId);
  const inspectingTracker = selectedNode?.contract.id === 'player.track';
  const inspectingContacts = selectedNode?.contract.id === 'contact.candidates';
  const trackingInProgress = run?.nodes.some(({ id, status }) => id === trackerId && status === 'running');
  const detections = useMemo(() => frameMap(detectorOutput), [detectorOutput]);
  const frameAlignment = useMemo(() => frameMap(alignment), [alignment]);
  const shuttleCandidates = useMemo(() => frameMap(candidateOutput), [candidateOutput]);
  const shuttleTracks = useMemo(() => frameMap(trackOutput), [trackOutput]);
  const sampleRows = selectedNode?.contract.id === 'player.detect' ? detectorOutput
    : inspectingContacts ? contactCandidates
    : inspectingTracker ? playerTracks?.sourceFrames
    : selectedSchema === 'court-fit@1' ? framePlan?.court
      : selectedSchema === 'frame-evidence@1' ? alignment
        : detectorOutput ?? trackOutput ?? candidateOutput ?? framePlan?.players;
  const exactSamples = useMemo(() => new Set(sampleRows?.map(({ frameId }) => frameId)), [sampleRows]);
  const samplePositions = useMemo(() => exactSamples.size ? frames.flatMap(({ id }, index) => exactSamples.has(id) ? [index] : []) : [],
    [frames, exactSamples]);
  const framePositions = useMemo(() => new Map(frames.map(({ id }, index) => [id, index])), [frames]);
  const boxedSamples = useMemo(() => detectorOutput?.filter(({ boxes, offset }) => boxes.length && offset), [detectorOutput]);
  const alignCourt = useMemo(() => {
    if (court?.alignment) return createCourtFrameAligner(court.alignment, width, height);
  }, [court, width, height]);
  const playback = useRecordingPlayback(media, setPosition, alignCourt);

  const { pause } = playback;
  useEffect(() => { if (!visible) pause(); }, [visible, pause]);

  function navigate(next: number) {
    if (next < 0 || next >= frames.length) return;
    playback.pause();
    setPosition(next);
  }

  return <FrameViewer media={media} position={position} frame={frames[position]} onNavigate={navigate}
    placement={null} marks={[]} playback={playback.playing} onPlaybackChange={playback.pause}
    showNavigation reviewedCount={0} resultSpeedKmh={null} automatic={{
      court: net && court ? { ...court, net: undefined } : court,
      alignCourt,
      courtOffsetAt: (frameId) => frameAlignment.get(frameId)?.offset,
      playersAt: (timeUs) => playersAt(tracked, timeUs),
      togglePlayback: () => {
        if (playback.playing) { playback.pause(); return; }
        const start = position === frames.length - 1 ? 0 : position;
        setPosition(start);
        playback.play(start);
      },
      seekAndPlay: (next) => {
        if (next < 0 || next >= frames.length) return;
        setPosition(next);
        playback.play(next, true);
      },
      renderFrameOverlay: ({ id }, { aligned, offset }) => {
        const detection = detections.get(id);
        return <>
          {aligned && net && <NetOverlay net={net} offset={offset} width={width} height={height} />}
          {!!detection?.boxes.length && detection.offset && <DetectionOverlay sample={detection} width={width} height={height} />}
          <ShuttleOverlay candidates={shuttleCandidates.get(id)} track={shuttleTracks.get(id)} width={width} height={height} />
        </>;
      },
      renderWorkspace: (viewer, { players, frame, aligned, image }) => {
        const previous = samplePositions.findLast((index) => index < position);
        const next = samplePositions.find((index) => index > position);
        const detection = frame ? detections.get(frame.id) : undefined;
        const showsBoxes = Boolean(detection?.boxes.length && detection.offset);
        const showBoxNavigation = Boolean(detectorId || boxedSamples?.length);
        function navigateToBox() {
          if (!frame || !boxedSamples?.length) return;
          const nearest = boxedSamples.reduce((best, sample) => Math.abs(sample.timeUs - frame.presentationUs)
            < Math.abs(best.timeUs - frame.presentationUs) ? sample : best);
          const index = framePositions.get(nearest.frameId);
          if (index !== undefined) navigate(index);
        }
        let frameNote = selectedReport?.reason ?? branchNote;
        if (!frameNote && playback.playing && selectedNode && selectedNode.contract.id !== 'recording.input') {
          frameNote = 'Pause to inspect frame details.';
        }
        if (!frameNote && inspectingContacts && contactCandidates) {
          if (!contactCandidates.length) frameNote = 'No contact candidates found.';
          else if (frame && exactSamples.has(frame.id)) frameNote = 'Possible racket–shuttle contact on this frame.';
          else frameNote = `${contactCandidates.length} contact ${contactCandidates.length === 1 ? 'candidate' : 'candidates'} in this scan.`;
        }
        if (!frameNote && frame && trackingInProgress) {
          if (inspectingTracker && tracked?.status !== 'tracked') frameNote = 'Collecting detections to identify near-side players.';
          else if (!showsBoxes && tracked?.status === 'tracked' && frame.presentationUs > tracked.endUs) {
            frameNote = `Player tracking has reached ${(tracked.endUs / 1_000_000).toFixed(3)} s.`;
          }
        }
        if (!frameNote && frame && (detectorReport?.status === 'running' || detectorReport?.status === 'waiting') && !detection) {
          const latest = detectorOutput?.at(-1);
          if (!latest) frameNote = 'Waiting for the first player detection sample.';
          else if (frame.presentationUs > latest.timeUs) frameNote = `Player detection has reached ${(latest.timeUs / 1_000_000).toFixed(3)} s.`;
        }
        if (!frameNote && detection?.offset === null) frameNote = 'Court alignment was unavailable for this sample.';
        if (!frameNote && detection) frameNote = `${detection.boxes.length} ${detection.boxes.length === 1 ? 'person box' : 'person boxes'} on this frame.`;
        if (!frameNote && frame && detectorId && !detection) {
          frameNote = detectorReport?.reason ?? (aligned && players?.some(({ pointPx }) => pointPx)
            ? 'Player positions are interpolated between tracked samples.' : 'Person boxes are available on detection samples only.');
        }
        if (!frameNote && frame && sampleRows && !exactSamples.has(frame.id)) frameNote = 'The selected step has no sample on this frame.';
        return <div className="pipeline-viewer">
          <div className="pipeline-viewer-evidence" data-evidence-node={selectedNode?.id}>
            <strong title={selectedNode?.id}>{selectedNode ? stepLabel(selectedNode) : media.label}</strong>
            {frame && <span>{(frame.presentationUs / 1_000_000).toFixed(3)} s video time</span>}
          </div>
          <div className="pipeline-viewer-notes">
            {playback.failure && <p role="alert">Playback is unavailable. You can still review individual frames.</p>}
            {frameNote && <p>{frameNote}</p>}
            {(exactSamples.size > 0 || showBoxNavigation) && <div className="pipeline-sample-actions">
              {showBoxNavigation && <button type="button" disabled={!frame || !boxedSamples?.length || (!playback.playing && showsBoxes)}
                onClick={navigateToBox}>Nearest frame with boxes</button>}
              <button type="button" disabled={previous === undefined} onClick={() => previous !== undefined && navigate(previous)}>
                {inspectingContacts ? 'Previous candidate' : 'Previous sample'}</button>
              <button type="button" disabled={next === undefined} onClick={() => next !== undefined && navigate(next)}>
                {inspectingContacts ? 'Next candidate' : 'Next sample'}</button>
            </div>}
          </div>
          <div className="pipeline-viewer-body">{viewer}</div>
          {resultsHost && createPortal(inspectingContacts ? <div className="pipeline-contact-results">
            <h3>Contact candidates{contactCandidates && ` (${contactCandidates.length})`}</h3>
            {contactCandidates?.length ? <label className="pipeline-field">Review candidate
              <select value={frame && exactSamples.has(frame.id) ? frame.id : ''} onChange={(event) => {
                const index = framePositions.get(event.target.value);
                if (index !== undefined) navigate(index);
              }}>
                <option value="" disabled>Choose a frame</option>
                {samplePositions.map((index) => <option key={frames[index].id} value={frames[index].id}>
                  {(frames[index].presentationUs / 1_000_000).toFixed(3)} s · frame {index + 1}
                </option>)}
              </select>
            </label> : <p>{selectedReport?.reason ?? (contactCandidates ? 'No contact candidates found.'
              : run?.phase === 'cancelled' ? 'Run analysis again to see contact candidates.' : 'Waiting for contact candidates.')}</p>}
          </div> : <PipelineResults run={run} node={resultNode} frame={frame} image={image}
            width={width} height={height} viewerCourt={court} viewerAlignment={alignment} viewerAligned={aligned} />, resultsHost)}
        </div>;
      },
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}
