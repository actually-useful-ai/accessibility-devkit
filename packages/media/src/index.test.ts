// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  auditMedia,
  ensureAudioControl,
  findAutoplayingAudio,
  hasAudioDescription,
  hasCaptions,
  isAutoplayingAudio,
  linkTranscript,
  addTranscriptLink,
} from './index';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('caption checks', () => {
  it('detects a captions or subtitles track with a source', () => {
    document.body.innerHTML = `
      <video id="cc"><track kind="captions" src="cc.vtt" /></video>
      <video id="none"></video>
      <video id="empty"><track kind="captions" /></video>
    `;
    expect(hasCaptions(document.querySelector('#cc')!)).toBe(true);
    expect(hasCaptions(document.querySelector('#none')!)).toBe(false);
    expect(hasCaptions(document.querySelector('#empty')!)).toBe(false);
  });
});

describe('autoplay audio', () => {
  it('flags autoplaying, audible media only', () => {
    const audible = document.createElement('audio');
    audible.autoplay = true;
    audible.muted = false;
    const muted = document.createElement('audio');
    muted.autoplay = true;
    muted.muted = true;
    document.body.append(audible, muted);

    expect(isAutoplayingAudio(audible)).toBe(true);
    expect(isAutoplayingAudio(muted)).toBe(false);
    expect(findAutoplayingAudio()).toEqual([audible]);
  });
});

describe('media audit', () => {
  it('reports missing captions, autoplay audio, and unreachable media', () => {
    document.body.innerHTML = '<video id="v"></video>';
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = false;
    document.body.appendChild(audio);

    const issues = auditMedia().map((f) => f.issue);
    expect(issues).toContain('missing-captions'); // the video
    expect(issues).toContain('autoplay-audio'); // the audio
    expect(issues).toContain('missing-controls'); // the video (no controls, no autoplay)
  });

  it('accepts native controls on autoplaying audio and cites the right criteria', () => {
    document.body.innerHTML = '<audio autoplay controls></audio>';
    expect(auditMedia()).toEqual([]);

    document.body.innerHTML = '<audio autoplay></audio><audio></audio>';
    expect(auditMedia().map(({ issue, wcag }) => `${issue} ${wcag}`)).toEqual([
      'autoplay-audio 1.4.2',
      'missing-controls 2.1.1',
    ]);
  });
});

describe('remediation helpers', () => {
  it('injects a pause control for autoplaying media without controls', () => {
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = false;
    // jsdom never truly plays, so model an actively-playing element.
    Object.defineProperty(audio, 'paused', { value: false, configurable: true });
    audio.play = vi.fn().mockResolvedValue(undefined);
    audio.pause = vi.fn();
    document.body.appendChild(audio);

    const control = ensureAudioControl(audio);
    expect(control).not.toBeNull();
    expect(audio.nextElementSibling).toBe(control!.button);
    expect(control!.button.textContent).toBe('Pause');
    // The label changes with the state, so the button must not also be a toggle.
    expect(control!.button.hasAttribute('aria-pressed')).toBe(false);

    control!.remove();
    expect(audio.nextElementSibling).toBeNull();
  });

  it('does nothing when the element already has controls', () => {
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = false;
    audio.controls = true;
    expect(ensureAudioControl(audio)).toBeNull();
  });

  it('associates a transcript through aria-details, once', () => {
    const video = document.createElement('video');
    const transcript = document.createElement('div');
    document.body.append(video, transcript);

    linkTranscript(video, transcript);

    expect(transcript.id).not.toBe('');
    expect(video.getAttribute('aria-details')).toBe(transcript.id);
    expect(video.hasAttribute('aria-describedby')).toBe(false);

    linkTranscript(video, transcript);
    expect(video.getAttribute('aria-details')).toBe(transcript.id);
  });

  it('adds one visible link to the transcript after the player', () => {
    document.body.innerHTML = '<video></video><section>Words</section>';
    const video = document.querySelector('video')!;
    const transcript = document.querySelector('section')!;

    const link = addTranscriptLink(video, transcript, 'Transcript of the keynote');

    expect(video.nextElementSibling).toBe(link);
    expect(link.getAttribute('href')).toBe(`#${transcript.id}`);
    expect(link.textContent).toBe('Transcript of the keynote');
    expect(addTranscriptLink(video, transcript)).toBe(link);
    expect(document.querySelectorAll('a')).toHaveLength(1);
  });
});

describe('track sources', () => {
  it('does not count a track with an empty src', () => {
    document.body.innerHTML =
      '<video><track kind="captions" src=""><track kind="descriptions" src=" "></video>';
    const video = document.querySelector('video')!;
    expect(hasCaptions(video)).toBe(false);
    expect(hasAudioDescription(video)).toBe(false);
  });
});

describe('transcript and iframe regressions', () => {
  it('reuses the transcript link after an audio control is inserted', () => {
    document.body.innerHTML = '<audio autoplay></audio><section id="transcript">Words</section>';
    const media = document.querySelector('audio')!;
    const transcript = document.querySelector('section')!;
    const link = addTranscriptLink(media, transcript);
    const control = ensureAudioControl(media)!;
    try {
      expect(media.nextElementSibling).toBe(control.button);
      expect(addTranscriptLink(media, transcript)).toBe(link);
      expect(document.querySelectorAll('a')).toHaveLength(1);
      link.remove();
      const replacement = addTranscriptLink(media, transcript);
      expect(replacement).not.toBe(link);
      expect(replacement.isConnected).toBe(true);
      replacement.href = '#elsewhere';
      const corrected = addTranscriptLink(media, transcript);
      expect(corrected).not.toBe(replacement);
      expect(corrected.getAttribute('href')).toBe('#transcript');
    } finally {
      control.remove();
    }
  });

  it('audits video elements from an iframe', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<video controls></video>';
    expect(auditMedia(doc).map((finding) => finding.issue)).toEqual(['missing-captions']);
  });

  it('reuses an existing iframe transcript link', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.body.innerHTML =
      '<video></video><a href="#transcript">Transcript</a><section id="transcript">Words</section>';
    const link = doc.querySelector('a')!;
    expect(addTranscriptLink(doc.querySelector('video')!, doc.querySelector('section')!)).toBe(
      link,
    );
  });
});
