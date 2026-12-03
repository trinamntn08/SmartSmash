import { useLayoutEffect, useRef, useState } from 'react';
import { createAnalysisFlow } from '../analysis/flow/browser';
import type { FlowGraph } from '../flow';
import type { FlowRun } from '../analysis/badminton';
import type { PresentationReviewMedia } from '../media/contracts';

type Session = { readonly media: PresentationReviewMedia; readonly flow: ReturnType<typeof createAnalysisFlow> };

/** Keeps one analysis session for the open recording and follows the run it is showing. */
export function useFlowRun(media: PresentationReviewMedia | null) {
  const [session, setSession] = useState<Session | null>(null);
  const [run, setRun] = useState<FlowRun | null>(null);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [runError, setRunError] = useState('');
  // Identifies the run in flight. Updates from any other run are ignored.
  const request = useRef<object | null>(null);

  useLayoutEffect(() => {
    if (!media) { setSession(null); return; }
    const flow = createAnalysisFlow(media, { inspection: true });
    setSession({ media, flow });
    return () => { request.current = null; flow.dispose(); };
  }, [media]);

  const active = session?.media === media ? session.flow : null;

  /** Cancels the run in flight and clears what the last run reported. */
  function invalidate() {
    request.current = null;
    active?.cancel();
    setRun(null);
    setRunError('');
    setRunning(false);
    setCancelling(false);
  }

  /** Starts a run of the graph and tells whether it started. Nothing starts without a session or while a run is in flight. */
  function start(graph: FlowGraph) {
    if (!active || request.current) return false;
    const token = {};
    request.current = token;
    setRunning(true);
    setRun(null);
    setRunError('');
    const publish = (next: FlowRun) => { if (request.current === token) setRun(next); };
    void (async () => {
      try { publish(await active.run(graph, publish)); }
      catch (error) {
        if (request.current === token) setRunError(error instanceof Error ? error.message : 'The workflow could not finish.');
      } finally {
        if (request.current === token) { request.current = null; setRunning(false); setCancelling(false); }
      }
    })();
    return true;
  }

  function cancel() {
    setCancelling(true);
    active?.cancel();
  }

  return { ready: active !== null, run, running, cancelling, runError, start, cancel, invalidate };
}
