import { useRef, useState } from 'react';
import type { QualityIssue } from '../measurement/contracts';

interface RecordingPickerProps {
  readonly busy: boolean;
  readonly openingLocal: boolean;
  readonly issue: QualityIssue | null;
  readonly onImport: (recording: File, manifest: File | null) => void;
  readonly onClearIssue: () => void;
  readonly onOpenLink?: () => void;
}

export function RecordingPicker({
  busy, openingLocal, issue, onImport, onClearIssue, onOpenLink,
}: RecordingPickerProps) {
  const localFile = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState<File | null>(null);
  const [manifest, setManifest] = useState<File | null>(null);

  return <section className="panel open-panel" aria-labelledby="open-title">
    <div className="open-panel-heading">
      <h3 id="open-title">Open a recording</h3>
      <p>Use footage filmed from behind the baseline with the court lines visible.</p>
    </div>
    <div className="recording-sources">
      <button type="button" className="recording-source" aria-disabled={busy}
        aria-labelledby="local-source-title" aria-describedby="local-source-description"
        onClick={() => { if (!busy) localFile.current?.click(); }}>
        <span id="local-source-title">Load local file</span>
        <small id="local-source-description">MP4 from this device</small>
      </button>
      <input type="file" ref={localFile} accept="video/mp4,.mp4" aria-label="Local MP4" hidden
        disabled={busy} onChange={(event) => {
          const selectedFile = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (selectedFile) onImport(selectedFile, null);
        }} />
      {onOpenLink && <button type="button" className="recording-source" aria-haspopup="dialog" aria-disabled={busy}
        aria-labelledby="link-source-title" aria-describedby="link-source-description"
        onClick={() => { if (!busy) onOpenLink(); }}>
        <span id="link-source-title">Open link</span>
        <small id="link-source-description">Direct MP4 or YouTube reference</small>
      </button>}
    </div>
    <p className="recording-import-status" role="status">{openingLocal ? 'Checking recording…' : ''}</p>
    <p className="privacy-note">Local recordings stay on this device.</p>
    <details className="synthetic-import recording-fixture">
      <summary>Synthetic measurement tools</summary>
      <form className="recording-fixture-form" onSubmit={(event) => {
        event.preventDefault();
        if (recording && manifest && !busy) onImport(recording, manifest);
      }}>
        <label className="file-field"><span>Recording</span>
          <input type="file" accept="video/mp4,.mp4" disabled={busy}
            onChange={(event) => { setRecording(event.currentTarget.files?.[0] ?? null); onClearIssue(); }} />
        </label>
        <label className="file-field"><span>Timing manifest</span>
          <input type="file" accept="application/json,.json" disabled={busy}
            onChange={(event) => { setManifest(event.currentTarget.files?.[0] ?? null); onClearIssue(); }} />
        </label>
        <button type="submit" disabled={!recording || !manifest || busy}>Open recording</button>
      </form>
    </details>
    {issue && <div className="alert" role="alert">
      <strong>{issue.stage === 'timing' ? 'Capture timing unverified' : 'Recording could not be decoded'}</strong>
      <p>{issue.message}</p>
    </div>}
  </section>;
}
