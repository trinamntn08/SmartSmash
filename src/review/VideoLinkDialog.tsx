import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { parseVideoLink, youtubeWatchUrl } from '../media/video-link';
import type { Mp4Link, YouTubeLink } from '../media/video-link';

interface Bookmark {
  readonly id: number;
  readonly seconds: number;
  readonly note: string;
}

interface VideoLinkDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  readonly issue: string | null;
  readonly onOpenMp4: (source: Mp4Link, manifest: File | null) => void;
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
  open, loading, issue, onOpenMp4, onClearIssue, onCancelImport, onClose,
}: VideoLinkDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const manifestField = useRef<HTMLInputElement>(null);
  const referenceHeading = useRef<HTMLHeadingElement>(null);
  const nextBookmark = useRef(1);
  const [url, setUrl] = useState('');
  const [manifest, setManifest] = useState<File | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [source, setSource] = useState<YouTubeLink | null>(null);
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
    setNote('');
    setBookmarkError(null);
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
            autoComplete="off" spellCheck={false} aria-invalid={Boolean(linkError)}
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
          ? 'Watch in a new tab, or add a reference to keep bookmarks in SmartSmash.'
          : 'Paste a YouTube video link for playback and bookmarks, or a direct MP4 link for rally analysis.'}</p>
        {isMp4 && <div className="link-manifest-field">
          <label className="file-field">
            <span>Timing manifest (optional)</span>
            <input type="file" accept="application/json,.json" disabled={loading} ref={manifestField}
              aria-describedby="link-manifest-help"
              onChange={(event) => { setManifest(event.target.files?.[0] ?? null); onClearIssue(); }} />
          </label>
          <small id="link-manifest-help">A matching manifest enables smash speed measurements.</small>
        </div>}
        {(linkError || issue) && <p className="alert" role="alert">{linkError ?? issue}</p>}
        {loading && <p role="status">Opening MP4…</p>}
        <div className="actions">
          {newYoutubeHref && <a className="video-link-action primary" href={newYoutubeHref}
            target="_blank" rel="noreferrer">Open on YouTube</a>}
          <button className={youtubeHref ? undefined : 'primary'} type="submit" disabled={loading}>
            {youtubeHref ? 'Add YouTube reference' : 'Open video link'}
          </button>
          {loading && <button type="button" onClick={onCancelImport}>Cancel import</button>}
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
      </section>}
    </div>
  </dialog>;
}
