# @accessibility-devkit/media

Utilities for auditory and media accessibility: caption and audio-description checks, autoplay-audio detection, transcript association, and an injected pause control. These support people who are Deaf or hard of hearing, and anyone disrupted by unexpected sound.

```bash
npm install @accessibility-devkit/media
```

Static checks cannot judge caption accuracy, audio-description quality, transcript completeness, or player usability. Review the final media manually in the browser and with supported assistive technology.

## Track Checks (WCAG 1.2.2 / 1.2.5)

### hasCaptions / hasAudioDescription

```ts
import { hasCaptions, hasAudioDescription } from '@accessibility-devkit/media';

hasCaptions(video); // true if a captions/subtitles track with a src exists
hasAudioDescription(video); // true if a descriptions track with a src exists
```

## Autoplay Audio (WCAG 1.4.2)

### isAutoplayingAudio / findAutoplayingAudio

```ts
import { findAutoplayingAudio } from '@accessibility-devkit/media';

findAutoplayingAudio(document.body); // media that autoplays audible sound
```

## Media Audit

### auditMedia

Reports the most common media problems: videos without captions (1.2.2), media that autoplays audible sound without native controls (1.4.2), and media with neither controls nor autoplay, which needs a keyboard-operable control of its own (2.1.1). The audit cannot tell how long a sound lasts; 1.4.2 applies only to audio that plays for more than three seconds.

```ts
import { auditMedia } from '@accessibility-devkit/media';

for (const finding of auditMedia()) {
  console.warn(`[${finding.wcag}] ${finding.issue}`, finding.detail, finding.element);
}
```

Videos supplied from same-origin iframes receive the same caption checks.

Static markup only — it cannot judge caption quality or find a transcript elsewhere on the page.

## Remediation Helpers

### ensureAudioControl

Adds a labelled pause/play button after any autoplaying, audible media element that lacks native controls.

```ts
import { findAutoplayingAudio, ensureAudioControl } from '@accessibility-devkit/media';

findAutoplayingAudio().forEach(ensureAudioControl);
```

### linkTranscript

Associates a transcript element with a player through `aria-details`, so assistive technology that supports it can say the player has details and move to them. It does not use `aria-describedby`, which would read the whole transcript as one flat string.

```ts
import { addTranscriptLink, linkTranscript } from '@accessibility-devkit/media';

const transcript = document.querySelector<HTMLElement>('#episode-transcript')!;
linkTranscript(video, transcript);
addTranscriptLink(video, transcript, 'Transcript of the keynote');
```

### addTranscriptLink

Inserts a visible link to the transcript straight after the player. Support for `aria-details` varies between screen readers, and a visible link also serves people who do not use one, so use both.

Repeated calls reuse the connected link for the same transcript even after another control is inserted beside the player, including links from same-origin iframes.

## Further reading

The [DCMP Captioning Key](https://dcmp.org/learn/captioningkey) describes what good captions contain. `hasCaptions` only confirms a track exists; someone still has to read the captions against the audio.

## License

MIT. Author: Luke Steuber.
