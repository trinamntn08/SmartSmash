import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { parseVideoLink, youtubeWatchUrl } from '../media/video-link';
import type { Mp4Link, YouTubeLink } from '../media/video-link';
import { emptyReferenceRally } from '../analysis/rally/reference-rally';
import type { ReferenceRally } from '../analysis/rally/reference-rally';
import { ReferenceRallyPanel } from './ReferenceRallyPanel';

interface Bookmark {
  readonly id: number;
  readonly seconds: number;
  readonly note: string;
}

interface VideoLinkDialogProps {
  readonly open: boolean;
  readonly opening: 'link' | 'reference-file' | null;
  readonly issue: string | null;
  readonly onOpenMp4: (source: Mp4Link, manifest: File | null) => void;
  readonly onOpenReferenceFile: (source: YouTubeLink, file: File) => void;
  readonly onClearIssue: () => void;
  readonly onCancelImport: () => void;
  readonly onClose: () => void;
}

function bookmarkSeconds(value: string): number | null {
  const parts = value.trim().split(':');
  if (parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const numbers = parts.map(Number);
  if (numbers.slice(1).some((part) => part >= 60)) return null;
  const seconds = numbers.reduce((total, part) => total * 60 + part, 0);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

function timestamp(seconds: number): string {
  const tens = String(seconds % 60).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${tens}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${tens}`;
}

export function VideoLinkDialog({
  open, opening, issue, onOpenMp4, onOpenReferenceFile, onClearIssue, onCancelImport, onClose,
}: VideoLinkDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const manifestField = useRef<HTMLInputElement>(null);
  const referenceHeading = useRef<HTMLHeadingElement>(null);
  const clipField = useRef<HTMLInputElement>(null);
  const nextBookmark = useRef(1);
  const [url, setUrl] = useState('');
  const [manifest, setManifest] = useState<File | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [source, setSource] = useState<YouTubeLink | null>(null);
  const [rallies, setRallies] = useState(new Map<string, ReferenceRally>());
  const [clip, setClip] = useState<File | null>(null);
  const [issueTarget, setIssueTarget] = useState<'link' | 'reference-file'>('link');
  const [bookmarks, setBookmarks] = useState(new Map<string, readonly Bookmark[]>());
  const [timeText, setTimeText] = useState('0:00');
  const [note, setNote] = useState('');
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);
  const parsed = parseVideoLink(url);
  const isMp4 = parsed.ok && parsed.value.kind === 'mp4';
  const youtubeHref = parsed.ok && parsed.value.kind === 'youtube' ? youtubeWatchUrl(parsed.value) : null;
  const referenceHref = source && youtubeWatchUrl(source);
  const newYoutubeHref = youtubeHref !== referenceHref ? youtubeHref : null;
  const currentBookmarks = source ? bookmarks.get(source.videoId) ?? [] : [];
  const loading = opening !== null;
  const urlIssue = linkError ?? (issueTarget === 'link' ? issue : null);
  const clipIssue = issueTarget === 'reference-file' ? issue : null;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      urlField.current?.focus();
    } else if (!open && element.open) {
      element.close();
      setUrl('');
      setManifest(null);
      setLinkError(null);
      setClip(null);
      if (clipField.current) clipField.current.value = '';
    }
  }, [open]);

  useEffect(() => {
    if (source) referenceHeading.current?.focus();
  }, [source]);

  function submitLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    onClearIssue();
    if (!parsed.ok) {
      setLinkError(parsed.issue.message);
      urlField.current?.focus();
      return;
    }
    if (parsed.value.kind === 'mp4') {
      setIssueTarget('link');
      onOpenMp4(parsed.value, manifest);
      return;
    }
    if (youtubeHref === referenceHref) {
      referenceHeading.current?.focus();
      return;
    }
    setSource(parsed.value);
    setTimeText(timestamp(parsed.value.startSeconds));
    setManifest(null);
    if (source?.videoId !== parsed.value.videoId) setClip(null);
    setNote('');
    setBookmarkError(null);
  }

  function submitClip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || !clip || loading) return;
    setIssueTarget('reference-file');
    onOpenReferenceFile(source, clip);
  }

  function submitBookmark(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || loading) return;
    const seconds = bookmarkSeconds(timeText);
    if (seconds === null) {
      setBookmarkError('Enter a timestamp such as 1:23 or 83.');
      return;
    }
    const bookmark = { id: nextBookmark.current++, seconds, note: note.trim() };
    setBookmarks((previous) => new Map(previous).set(source.videoId, [...(previous.get(source.videoId) ?? []), bookmark]));
    setBookmarkError(null);
    setNote('');
  }

  function removeBookmark(videoId: string, id: number) {
    setBookmarks((previous) => new Map(previous).set(videoId, (previous.get(videoId) ?? [])
      .filter((bookmark) => bookmark.id !== id)));
  }

  return <dialog className="video-link-dialog" ref={dialog} aria-labelledby="video-link-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="link-dialog-content">
      <header className="link-dialog-header">
        <h2 id="video-link-title">Open link</h2>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      <form className="link-import-form" onSubmit={submitLink} noValidate>
        <label className="stacked-field">
          <span>Video URL</span>
          <input type="url" inputMode="url" ref={urlField} value={url} disabled={loading}
            autoComplete="off" spellCheck={false} aria-invalid={Boolean(urlIssue)}
            aria-describedby="video-link-help"
            onChange={(event) => {
              setUrl(event.target.value);
              setLinkError(null);
              setManifest(null);
              if (manifestField.current) manifestField.current.value = '';
              onClearIssue();
            }} />
        </label>
        <p id="video-link-help">{youtubeHref
          ? 'Add a reference to keep bookmarks or attach a recording for automatic analysis. Playback opens on YouTube.'
          : 'Use a direct MP4 link for automatic analysis or add a YouTube reference.'}</p>
        {isMp4 && <details className="synthetic-import" open={manifest ? true : undefined}>
          <summary>Synthetic measurement tools</summary>
          <label className="file-field">
            <span>Timing manifest (optional)</span>
            <input type="file" accept="application/json,.json" disabled={loading} ref={manifestField}
              aria-describedby="link-manifest-help"
              onChange={(event) => { setManifest(event.target.files?.[0] ?? null); onClearIssue(); }} />
          </label>
          <small id="link-manifest-help">Use the matching manifest for a synthetic measurement fixture.</small>
        </details>}
        {urlIssue && <p className="alert" role="alert">{urlIssue}</p>}
        {opening === 'link' && <p role="status">Opening MP4…</p>}
        <div className="actions">
          <button className="primary" type="submit" disabled={loading}>
            {youtubeHref ? 'Add YouTube reference' : 'Open video link'}
          </button>
          {newYoutubeHref && <a className="video-link-action" href={newYoutubeHref}
            target="_blank" rel="noreferrer">Open on YouTube</a>}
          {opening === 'link' && <button type="button" onClick={onCancelImport}>Cancel import</button>}
        </div>
      </form>
      <p className="sr-only" role="status">{source && 'YouTube reference added.'}</p>
      {source && referenceHref && <section className="link-reference" aria-labelledby="youtube-reference-title">
        <div className="link-reference-header">
          <div>
            <h3 id="youtube-reference-title" ref={referenceHeading} tabIndex={-1}>YouTube reference</h3>
            <p>Start at {timestamp(source.startSeconds)}</p>
          </div>
          <a className={newYoutubeHref ? 'video-link-action' : 'video-link-action primary'} href={referenceHref}
            target="_blank" rel="noreferrer">{newYoutubeHref ? 'Open reference on YouTube' : 'Open on YouTube'}</a>
        </div>
        <section className="link-reference-section" aria-labelledby="reference-clip-title">
          <h4 id="reference-clip-title">Frame-by-frame analysis</h4>
          <p id="reference-clip-help">Attach a local H.264 MP4 to detect the court and track players on the near side.
            The clip uses its own timeline.</p>
          <form className="link-reference-form" onSubmit={submitClip}>
            <label className="file-field">
              <span>Local MP4</span>
              <input key={source.videoId} type="file" accept="video/mp4,.mp4" ref={clipField} disabled={loading}
                aria-describedby="reference-clip-help" aria-invalid={Boolean(clipIssue)}
                onChange={(event) => { setClip(event.target.files?.[0] ?? null); onClearIssue(); }} />
            </label>
            {clipIssue && <p className="alert" role="alert">{clipIssue}</p>}
            {opening === 'reference-file' && <p role="status">Opening MP4…</p>}
            <div className="actions">
              <button type="submit" disabled={!clip || loading}>Analyze MP4</button>
              {opening === 'reference-file' && <button type="button" onClick={onCancelImport}>Cancel import</button>}
            </div>
          </form>
        </section>
        <section className="link-reference-section" aria-labelledby="reference-bookmarks-title">
          <h4 id="reference-bookmarks-title">Bookmarks</h4>
          <form className="link-bookmark-form" onSubmit={submitBookmark}>
            <label className="stacked-field">
              <span>Bookmark time</span>
              <input type="text" value={timeText} maxLength={18} disabled={loading}
                aria-invalid={Boolean(bookmarkError)} aria-describedby="bookmark-time-help"
                onChange={(event) => { setTimeText(event.target.value); setBookmarkError(null); }} />
            </label>
            <small id="bookmark-time-help">Use seconds, M:SS, or H:MM:SS.</small>
            <label className="stacked-field">
              <span>Bookmark note</span>
              <textarea value={note} rows={2} maxLength={500} disabled={loading}
                onChange={(event) => setNote(event.target.value)} />
            </label>
            {bookmarkError && <p className="alert" role="alert">{bookmarkError}</p>}
            <div className="actions"><button type="submit" disabled={loading}>Add bookmark</button></div>
          </form>
          {currentBookmarks.length > 0 && <ul className="link-bookmark-list" aria-label="Bookmarks">
            {currentBookmarks.map((bookmark) => <li key={bookmark.id}>
              <a href={youtubeWatchUrl(source, bookmark.seconds)} target="_blank" rel="noreferrer"
                aria-label={`Open ${timestamp(bookmark.seconds)} on YouTube`}>{timestamp(bookmark.seconds)}</a>
              <span>{bookmark.note}</span>
              <button type="button" aria-label={`Remove bookmark at ${timestamp(bookmark.seconds)}`}
                disabled={loading} onClick={() => removeBookmark(source.videoId, bookmark.id)}>Remove</button>
            </li>)}
          </ul>}
        </section>
        <details className="link-reference-section reference-annotations">
          <summary>Development annotations</summary>
          <ReferenceRallyPanel key={source.videoId} source={source} disabled={loading}
            rally={rallies.get(source.videoId) ?? emptyReferenceRally}
            onChange={(rally) => setRallies((previous) => new Map(previous).set(source.videoId, rally))} />
        </details>
      </section>}
    </div>
  </dialog>;
}
