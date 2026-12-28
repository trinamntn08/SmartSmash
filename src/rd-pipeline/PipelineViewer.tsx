import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FlowRun } from '../analysis/badminton';
import { createCourtFrameAligner } from '../analysis/court/court-alignment';
import type { PresentationReviewMedia } from '../media/contracts';
import { stepLabel } from './step-labels';
import { DetectionOverlay, NetOverlay, ShuttleOverlay } from '../review/flow-overlays';
import { FlightOverlay, useTrajectory } from '../review/FlightOverlay';
import { FlightInspection } from './FlightInspection';
import { FrameViewer } from '../review/FrameViewer';
import { PipelineResults } from './PipelineResults';
import { frameMap, playersAt, useBranchArtifacts } from './branch-artifacts';
import { frameNote, videoSeconds } from './frame-note';
import { useRecordingPlayback } from '../review/useRecordingPlayback';

export function PipelineViewer({ media, run, selected, visible, resultsHost, resultNode, openResults }: {
  readonly media: PresentationReviewMedia;
  readonly run: FlowRun | null;
  readonly selected: string | null;
  readonly visible: boolean;
  readonly resultsHost: HTMLElement | null;
  readonly resultNode: string | null;
  readonly openResults: () => void;
}) {
  const [position, setPosition] = useState(0);
  const [showTrajectory, setShowTrajectory] = useState(true);
  const focusInspection = useRef(false);
  useEffect(() => {
    if (resultsHost && focusInspection.current) {
      resultsHost.querySelector<HTMLInputElement>('.flight-check input')?.focus();
      focusInspection.current = false;
    }
  }, [resultsHost]);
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
  const contacts = value('contact-events@1');
  const shots = value('shot-classes@1');
  const model = value('flight-estimates@1');
  const projected = useMemo(() => model?.flights.flatMap((flight, segment) =>
    flight.samples.map(sample => ({ ...sample, segment }))), [model]);
  const observedAt = useTrajectory(trackOutput);
  const modeledAt = useTrajectory(projected);
  const contactFrames = useMemo(() => new Set(contacts?.map(event => event.frameId)), [contacts]);
  const framePlan = value('frame-plan@1');
  const { width, height } = media.geometry;
  const { frames } = media.index;
  const selectedNode = run?.graph.nodes.find(({ id }) => id === selected);
  const selectedReport = run?.nodes.find(({ id }) => id === selected);
  const detectorReport = run?.nodes.find(({ id }) => id === detectorId);
  const inspectingTracker = selectedNode?.contract.id === 'player.track';
  const inspectingContacts = selectedNode?.contract.id === 'contact.candidates';
  const inspectingFlight = selectedNode && ['shuttle.detect', 'shuttle.track', 'shuttle.refine', 'contact.detect',
    'shot.classify', 'flight.fit'].includes(selectedNode.contract.id);
  const trackingInProgress = run?.nodes.some(({ id, status }) => id === trackerId && status === 'running');
  const detections = useMemo(() => frameMap(detectorOutput), [detectorOutput]);
  const frameAlignment = useMemo(() => frameMap(alignment), [alignment]);
  const shuttleCandidates = useMemo(() => frameMap(candidateOutput), [candidateOutput]);
  const shuttleTracks = useMemo(() => frameMap(trackOutput), [trackOutput]);
  const sampleRows = selectedNode?.contract.id === 'player.detect' ? detectorOutput
    : inspectingContacts ? contactCandidates
    : inspectingFlight ? shots ?? (selectedNode.contract.id === 'contact.detect' ? contacts : trackOutput ?? candidateOutput)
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
          {showTrajectory && <FlightOverlay observed={observedAt(id)} model={modeledAt(id)} contact={contactFrames.has(id)}
            width={width} height={height} />}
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
        const note = frameNote({
          stepReason: selectedReport?.reason, branchNote, playing: playback.playing, contract: selectedNode?.contract.id,
          contactCandidates: contactCandidates?.length, frame, sampleFrameIds: sampleRows && exactSamples, detection,
          trackingInProgress, trackedEndUs: tracked?.status === 'tracked' ? tracked.endUs : undefined,
          detectorId, detectorStatus: detectorReport?.status, detectorReason: detectorReport?.reason,
          latestDetectionUs: detectorOutput?.at(-1)?.timeUs,
          playersOnFrame: Boolean(aligned && players?.some(({ pointPx }) => pointPx)),
        });
        return <div className="pipeline-viewer">
          <div className="pipeline-viewer-evidence" data-evidence-node={selectedNode?.id}>
            <strong title={selectedNode?.id}>{selectedNode ? stepLabel(selectedNode) : media.label}</strong>
            {frame && <span>{videoSeconds(frame.presentationUs)} s video time</span>}
          </div>
          <div className="pipeline-viewer-notes">
            {playback.failure && <p role="alert">Playback is unavailable. You can still review individual frames.</p>}
            {note && <p>{note}</p>}
            {inspectingFlight && !resultsHost && <button type="button" onClick={() => {
              focusInspection.current = true;
              openResults();
            }}>Inspect flight</button>}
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
          {resultsHost && createPortal(inspectingFlight && run && selected ? <FlightInspection
            run={run} node={selected} image={playback.playing ? null : image} frame={frame} width={width} height={height}
            candidate={frame ? shuttleCandidates.get(frame.id) : undefined} track={frame ? shuttleTracks.get(frame.id) : undefined}
            tracks={trackOutput} model={model} contacts={contacts} shots={shots} showTrajectory={showTrajectory}
            setShowTrajectory={setShowTrajectory} navigate={id => {
              const index = framePositions.get(id);
              if (index !== undefined) navigate(index);
            }} /> : inspectingContacts ? <div className="pipeline-contact-results">
            <h3>Contact candidates{contactCandidates && ` (${contactCandidates.length})`}</h3>
            {contactCandidates?.length ? <label className="pipeline-field">Review candidate
              <select value={frame && exactSamples.has(frame.id) ? frame.id : ''} onChange={(event) => {
                const index = framePositions.get(event.target.value);
                if (index !== undefined) navigate(index);
              }}>
                <option value="" disabled>Choose a frame</option>
                {samplePositions.map((index) => <option key={frames[index].id} value={frames[index].id}>
                  {videoSeconds(frames[index].presentationUs)} s · frame {index + 1}
                </option>)}
              </select>
            </label> : <p>{selectedReport?.reason ?? (contactCandidates ? 'No contact candidates found.'
              : run?.phase === 'cancelled' ? 'Run the workflow again to see contact candidates.' : 'Waiting for contact candidates.')}</p>}
          </div> : <PipelineResults run={run} node={resultNode} frame={frame} image={image}
            width={width} height={height} viewerCourt={court} viewerAlignment={alignment} viewerAligned={aligned} />, resultsHost)}
        </div>;
      },
      video: { ref: playback.videoRef, position: playback.presentedFrame?.position ?? null, courtOffset: playback.presentedFrame?.courtOffset },
    }} />;
}
