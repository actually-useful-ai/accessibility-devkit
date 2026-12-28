/**
 * @module @accessibility-devkit/media
 * Utilities for auditory and media accessibility: caption and audio-description
 * checks, autoplay-audio detection, transcript association, and an injected
 * pause control. These support people who are Deaf or hard of hearing, and
 * anyone disrupted by unexpected sound.
 */

// ============================================================
// Track Checks (WCAG 1.2.2 Captions, 1.2.5 Audio Description)
// ============================================================

/** An empty src resolves to the page's own address, so the attribute is read instead. */
function hasSource(track: HTMLTrackElement): boolean {
  return Boolean(track.getAttribute('src')?.trim());
}

/**
 * Returns true if a video has at least one captions or subtitles track with a
 * source (WCAG 1.2.2).
 *
 * @param video - The video element to inspect
 */
export function hasCaptions(video: HTMLVideoElement): boolean {
  return Array.from(video.querySelectorAll('track')).some(
    (track) => (track.kind === 'captions' || track.kind === 'subtitles') && hasSource(track),
  );
}

/**
 * Returns true if a video has an audio-description track with a source
 * (WCAG 1.2.5). Audio description tracks are declared as `kind="descriptions"`.
 *
 * @param video - The video element to inspect
 */
export function hasAudioDescription(video: HTMLVideoElement): boolean {
  return Array.from(video.querySelectorAll('track')).some(
    (track) => track.kind === 'descriptions' && hasSource(track),
  );
}

// ============================================================
// Autoplay Audio (WCAG 1.4.2 Audio Control)
// ============================================================

/**
 * Returns true if a media element is set to autoplay with audible sound — the
 * condition WCAG 1.4.2 requires a pause/stop mechanism for.
 *
 * @param media - An `<audio>` or `<video>` element
 */
export function isAutoplayingAudio(media: HTMLMediaElement): boolean {
  return media.autoplay && !media.muted;
}

/**
 * Finds media elements in a subtree that autoplay audible sound.
 *
 * @param root - The subtree to scan (defaults to `document.body`)
 * @returns The offending `<audio>`/`<video>` elements
 */
export function findAutoplayingAudio(root: ParentNode = document.body): HTMLMediaElement[] {
  return Array.from(root.querySelectorAll<HTMLMediaElement>('audio, video')).filter(
    isAutoplayingAudio,
  );
}

// ============================================================
// Media Audit
// ============================================================

/** A media accessibility concern found by {@link auditMedia}. */
export interface MediaFinding {
  element: HTMLMediaElement;
  issue: 'missing-captions' | 'autoplay-audio' | 'missing-controls';
  /** The relevant WCAG success criterion. */
  wcag: string;
  detail: string;
}

/**
 * Inspects a subtree for the most common media accessibility problems: videos
 * without captions (1.2.2), media that autoplays audible sound without native
 * controls (1.4.2), and media exposing neither native controls nor autoplay
 * (leaving no obvious way to start it, 2.1.1). Static markup only — it cannot judge caption quality or whether
 * a transcript exists elsewhere on the page.
 *
 * @param root - The subtree to inspect (defaults to `document.body`)
 * @returns The findings, in document order
 */
export function auditMedia(root: ParentNode = document.body): MediaFinding[] {
  const findings: MediaFinding[] = [];
  const mediaElements = Array.from(root.querySelectorAll<HTMLMediaElement>('audio, video'));

  for (const media of mediaElements) {
    if (media.tagName === 'VIDEO' && !hasCaptions(media as HTMLVideoElement)) {
      findings.push({
        element: media,
        issue: 'missing-captions',
        wcag: '1.2.2',
        detail: 'Video has no captions or subtitles track.',
      });
    }
    // Native controls are a mechanism to pause or stop, which is what 1.4.2 asks for.
    if (isAutoplayingAudio(media) && !media.controls) {
      findings.push({
        element: media,
        issue: 'autoplay-audio',
        wcag: '1.4.2',
        detail: 'Media autoplays audible sound with no guaranteed pause mechanism.',
      });
    }
    if (!media.controls && !media.autoplay) {
      findings.push({
        element: media,
        issue: 'missing-controls',
        // 1.4.2 covers only audio that starts by itself. With nothing to start
        // this media, the question is whether a keyboard-operable control exists.
        wcag: '2.1.1',
        detail:
          'Media has neither native controls nor autoplay; confirm a keyboard-operable control starts it.',
      });
    }
  }

  return findings;
}

// ============================================================
// Remediation Helpers
// ============================================================

/** The control injected by {@link ensureAudioControl}. */
export interface AudioControl {
  /** The inserted button. */
  button: HTMLButtonElement;
  /** Remove the button and its listener. */
  remove: () => void;
}

/**
 * Ensures an autoplaying, audible media element has a way to stop it: if it
 * exposes no native controls, a labelled pause/play toggle button is inserted
 * immediately after it (WCAG 1.4.2). Returns `null` when no control is needed.
 *
 * @param media - The media element to guard
 * @returns The injected control, or `null` if the element is fine as-is
 *
 * @example
 * ```ts
 * findAutoplayingAudio().forEach(ensureAudioControl);
 * ```
 */
export function ensureAudioControl(media: HTMLMediaElement): AudioControl | null {
  if (!isAutoplayingAudio(media) || media.controls) return null;

  const doc = media.ownerDocument;
  const button = doc.createElement('button');
  button.type = 'button';

  const sync = (): void => {
    // The label names the action, so the button carries no aria-pressed: a
    // toggle button's label must stay the same while its state changes.
    button.textContent = media.paused ? 'Play' : 'Pause';
  };
  const onClick = (): void => {
    if (media.paused) void media.play();
    else media.pause();
    sync();
  };

  sync();
  button.addEventListener('click', onClick);
  media.addEventListener('play', sync);
  media.addEventListener('pause', sync);
  media.after(button);

  return {
    button,
    remove: () => {
      button.removeEventListener('click', onClick);
      media.removeEventListener('play', sync);
      media.removeEventListener('pause', sync);
      button.remove();
    },
  };
}

function ensureTranscriptId(transcript: HTMLElement): string {
  if (!transcript.id) {
    transcript.id = `transcript-${Math.random().toString(36).slice(2, 9)}`;
  }
  return transcript.id;
}

/**
 * Associates a transcript element with a media element via `aria-details`, so
 * assistive technology that supports it can say the player has details and
 * move to them. A missing `id` on the transcript is generated.
 *
 * `aria-describedby` is not used: a description is read out as one flat
 * string, which for a transcript means the whole text with its headings,
 * speaker names, and links removed. Support for `aria-details` varies, so
 * pair this with {@link addTranscriptLink}, which works for everyone.
 *
 * @param media - The media element
 * @param transcript - The element containing the transcript text
 *
 * @example
 * ```ts
 * linkTranscript(video, document.querySelector('#episode-transcript')!);
 * ```
 */
export function linkTranscript(media: HTMLMediaElement, transcript: HTMLElement): void {
  const id = ensureTranscriptId(transcript);
  const ids = new Set((media.getAttribute('aria-details') ?? '').split(/\s+/).filter(Boolean));
  ids.add(id);
  media.setAttribute('aria-details', Array.from(ids).join(' '));
}

const transcriptLinks = new WeakMap<HTMLMediaElement, HTMLAnchorElement>();

/**
 * Inserts a visible link to the transcript straight after the media element,
 * so anyone can reach it by sight, keyboard, or screen reader. A missing `id`
 * on the transcript is generated. Calling it again returns the same link.
 *
 * @param media - The media element
 * @param transcript - The element containing the transcript text
 * @param text - Link text. Defaults to "Transcript"; name the recording when a
 *   page has more than one.
 * @returns The link, for styling or removal
 *
 * @example
 * ```ts
 * addTranscriptLink(video, transcript, 'Transcript of the keynote');
 * ```
 */
export function addTranscriptLink(
  media: HTMLMediaElement,
  transcript: HTMLElement,
  text = 'Transcript',
): HTMLAnchorElement {
  const href = `#${ensureTranscriptId(transcript)}`;
  const existing = transcriptLinks.get(media);
  if (existing?.isConnected && existing.getAttribute('href') === href) return existing;
  const next = media.nextElementSibling;
  if (next?.tagName === 'A' && next.getAttribute('href') === href) {
    transcriptLinks.set(media, next as HTMLAnchorElement);
    return next as HTMLAnchorElement;
  }
  const link = media.ownerDocument.createElement('a');
  link.href = href;
  link.textContent = text;
  media.insertAdjacentElement('afterend', link);
  transcriptLinks.set(media, link);
  return link;
}
