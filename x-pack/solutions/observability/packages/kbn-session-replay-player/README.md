# @kbn/session-replay-player

Browser-only player for [rrweb](https://github.com/rrweb-io/rrweb) session recordings. The host
supplies the recording and the page around it; this package renders playback, a timeline with
markers, and the states a recording can be in (loading, unavailable, failed).

It does not call Elasticsearch, Kibana core or any HTTP API, and it has no routes. A page, a flyout
or a dashboard panel can all host it.

## Using it

```tsx
import React, { Suspense, useRef } from 'react';
import { SessionReplayPlayer } from '@kbn/session-replay-player';
import type { SessionReplayPlayerHandle } from '@kbn/session-replay-player';

const Replay = ({ sessionId, loadEvents }) => {
  const player = useRef<SessionReplayPlayerHandle>(null);

  return (
    <div style={{ height: 600 }}>
      <Suspense fallback={null}>
        <SessionReplayPlayer
          ref={player}
          sessionId={sessionId}
          recording={{ status: 'available', loadEvents }}
          initialOffsetMs={5_000}
          onTimeUpdate={(offsetMs, reason) => {
            // reason: 'playing' | 'paused' | 'seeked' | 'ended'
          }}
        />
      </Suspense>
    </div>
  );
};
```

The player fills its parent, so give the parent a height. It draws no border and has square corners until `hasBorder` and `borderRadius` say otherwise, so a host that frames it already, for example in a flyout body, gets no second border. It scales the recorded viewport to fit,
never above its recorded size, and refits when the parent or the recorded viewport changes size.

`SessionReplayPlayer` is lazy: importing the package does not load the player or rrweb. rrweb and
its stylesheet load when the first recording is ready to play.

### Props

| Prop | Meaning |
|---|---|
| `sessionId` | Identity of the recording. Changing it discards the player and starts over. |
| `recording` | Either `{ status: 'available', loadEvents, meta? }` or `{ status: 'unavailable', reason, action? }`. |
| `markers` | Optional `ReplayMarker[]` (`navigation`, `error`, `click`, `annotation`) shown on the timeline. A marker may carry an `icon` (an EUI icon type), drawn instead of its tick when it stands alone, and a `color`. |
| `markerStyles` | Optional styles per kind of marker. See [Styling markers](#styling-markers). |
| `allowedRemoteOrigins` | Origins recorded content may load images from. See [Remote content](#remote-content). |
| `initialOffsetMs` | Offset of the first frame, for deep links. |
| `rewindMs` | How far the back button jumps. Defaults to five seconds. |
| `actions` | Host content shown in the controls after the clock, for example a button that copies a link to the current moment. The player gives it a place and knows nothing else about it. |
| `fullscreenTarget` | The element that goes fullscreen, for a host that wraps the player in its own chrome. Defaults to the player. The fullscreen button is left out where the browser cannot do it. |
| `hasBorder` | Draws the theme's thin border around the player. Off by default. Named after `EuiPanel`'s prop. |
| `borderRadius` | `'none'` (default) or `'m'`, the corner radius of the player and of the notice above the recording, as `EuiPanel` offers it. |
| `togglePlaybackOnClick` | Clicking the recording plays or pauses it, and a translucent play or pause icon fades over it for one second. Playback started from the controls or the ref shows no icon. On by default; `false` leaves the recording unclickable. |
| `onTimeUpdate(offsetMs, reason)` | Reports the position, at most four times a second while playing and once for every pause, seek and end. |

The ref exposes `seek(offsetMs)`, `play()`, `pause()` and `getCurrentOffsetMs()`. The position stays
readable after the player unmounts, so a host can store it when the viewer leaves.

`deriveReplayMarkers(events)` builds navigation and click markers from the events themselves, for
hosts that have no other source.

## Thumbnails

`SessionReplayThumbnail` draws the first frame of a recording as a still picture, for lists. The
host fetches only the start of the recording, takes what the thumbnail needs from it, and passes it
in:

```tsx
import { SessionReplayThumbnail, extractThumbnailSnapshot } from '@kbn/session-replay-player';

const snapshot = extractThumbnailSnapshot(firstPageOfEvents); // undefined if there is nothing to draw

<Suspense fallback={null}>
  <SessionReplayThumbnail snapshot={snapshot} width={160} height={100} />
</Suspense>
```

The page is drawn once, when the thumbnail first scrolls into view, and never updates. Until then,
when there is no snapshot, and when drawing fails, a hatched placeholder shows. The page is drawn
in the same kind of sandboxed frame as the player and its snapshot goes through the same URL policy,
so scripts do not run and remote content is not fetched. A canvas shows its picture if the
recorder captured it in the first snapshot (it was already drawn when recording started), and the
hatched pattern otherwise.
`allowedRemoteOrigins` works as it does for the player.

## The recording

The host decides whether a recording exists, and why not. The player does not guess.

```ts
// There is a recording to play.
{ status: 'available', loadEvents, meta: { startTimestamp, endTimestamp } }

// There is not. `reason` selects the message; `action` is rendered under it.
{ status: 'unavailable', reason: 'noRecording' | 'sampledOut' | 'pastRetention', action }
```

`meta` is optional. When given, the timeline shows the full length before everything has loaded and
a seek past what has loaded waits for it instead of stopping short.

### The loader

`loadEvents` pages through the recording:

```ts
type ReplayEventsLoader = (request: {
  cursor?: string;        // absent for the first page
  signal: AbortSignal;    // aborted when the player goes away
}) => Promise<{
  events: ReplayEvent[];  // rrweb events in recording order; pages must not overlap
  nextCursor?: string;    // absent after the last page
}>;
```

- The cursor is opaque. The player returns whatever the loader gave it and nothing else.
- Requests run one at a time, so a cursor can depend on the page before it.
- A failed request is retried with the same cursor. A page is never applied twice.
- A cursor that comes back unchanged ends loading instead of looping forever.
- Playback starts once the first page contains a metadata event, a full snapshot and at least two
  more events. Later pages append while it plays.
- Events that are not rrweb events (types outside 0 to 7) are dropped before rrweb sees them.
- After 50,000 events the player asks whether to keep loading, and asks again after each further
  50,000.

The player never sees compressed payloads or storage chunks. Reassembling them is the host's job.

## What the player does

| Situation | What is shown |
|---|---|
| Loading the first page | A progress prompt. |
| `unavailable` | An empty prompt for the reason, with the host's action. |
| No events, or too few to play | "No recording" or "too short to play". |
| First page fails | An error prompt with a retry. |
| A later page fails | The recording stays playable; a notice offers a retry. |
| Loading stops early | A notice that only part of the recording is available. |
| Seek past what has loaded | Playback waits, shows a spinner, and continues from the target. |
| Playback reaches the end of what has loaded while pages arrive | The same wait, from the end. |
| Skip inactivity on | A stretch of more than four seconds without user activity is jumped over, to its end. A stretch that runs to the end of what has loaded while more is arriving waits, because its real end is not known. |

User activity is pointer movement, clicks, scrolling, typing, touch, dragging and text selection.
Page changes that nobody caused, such as timers and network updates, do not count, so a page that
animates while nobody touches it is still inactive. The same stretches are painted in orange on the
timeline until the playhead passes them, whether or not skipping is on, and the clock turns orange
while the playhead is inside one.

The controls use EUI components throughout: icon buttons for play, pause, back and fullscreen, a
popover with a selectable list for the speed (the current one is checked), and a toggle button for
skipping inactivity, which reads "Skipping inactivity" with a check while it is on. A host adds its
own control through `actions`. While the player is fullscreen, tooltips and popovers are placed
inside it, because the browser shows nothing outside the fullscreen element.

The timeline is a thin slider (arrow keys move five seconds, Page Up and Page Down thirty, Home and
End jump to the ends). Its handle is solid at rest and hollow only while the handle itself is hovered, and it can always
be dragged, whatever lies under the pointer. Markers never interrupt the bar: by default each sits
below it as a small square, and events closer than eight pixels merge into one square. A marker
takes the colour of its kind (red for errors, blue for page changes, grey for clicks), and a merged
one takes the colour of the most important kind it holds: error, then page change, then click. That
order is `MARKER_PRIORITY` in `src/model/marker_layout.ts`. Hovering a marker shows a popup with its
kind, time and details (a merged one lists up to five events, most severe first, and counts the rest), and pressing one
seeks to it. A marker that stands alone and carries an `icon` is drawn as that icon, in its kind's
colour; `deriveReplayMarkers` gives the first page of the recording a page icon, and no other marker has one. Markers are not keyboard-focusable; the arrow keys move the handle.

### Styling markers

`markerStyles` styles the markers of each kind (`navigation`, `error`, `click`, `annotation`); a kind without a style keeps the defaults above.

| Style | Effect |
| --- | --- |
| `placement` | `'below'` (default), `'above'`, or `'behind'`: where the kind's markers sit relative to the seekbar. Behind markers are centred on the line and drawn under it, and an icon behind the line at the very start leaves room before the line so it sits beside it; above and below ones get a row of their own, and the bar grows to make room for it. |
| `size` | `'xxs'`, `'xs'`, `'s'`, `'m'` or `'l'`: how big the kind's markers are. A tick is that many pixels wide (1, 2, 4, 8, 12), a square or dot that many across (4, 6, 8, 12, 16), an icon that many tall and wide (8, 12, 16, 20, 24). Defaults to `'xs'` for icons and `'xxs'` for ticks, squares and dots. |
| `placementOffsetPx` | Pixels between the centre of the seekbar and the centre of the kind's markers above or below it. Defaults to 12 for icons and 8 for the other shapes; ignored for `'behind'`. The bar grows to hold the furthest marker. |
| `shape` | `'square'` (default), `'dot'` or `'tick'` for markers that carry no icon: a small square, a small round dot, or a thin line. |
| `color` | One solid colour for every marker of the kind. |
| `palette` | Colours handed to the kind's markers in time order, repeating when they run out. |
| `icon` | The icon of the kind's markers that have none. |
| `clusterIcon` | The icon of markers merged into one. Defaults to the icon the markers have. |
| `clusterColor` | The colour of merged markers. Defaults to the last colour of the palette, then `color`. |
| `splitsLine` | Each marker of the kind starts a segment of the seekbar, painted in the marker's colour until the next one. |
| `breakOffsetPx` | Pixels cut from each side of a break between segments. Defaults to 1; 0 leaves no gap. |

Markers are laid out per placement, so those sharing one never overlap: they merge when closer than 8
pixels, or 16 where the row holds icons, which are wider. A marker's colour is its own `color`, else the next colour of its kind's `palette`, else the kind's `color`, else the
theme's. Segments and breaks are painted only: the time axis stays continuous, so pressing a gap seeks to the
boundary, and a marker merged into a cluster still starts its segment. A break that would leave less than two
pixels of a segment is left out. The *Segment markers* story shows a session details page's timeline and lets
you change every style.

## Security model

Recorded pages are untrusted input. The player assumes a recording can be hostile.

- **Scripts do not run.** rrweb renders into an iframe with `sandbox="allow-same-origin"` and no
  `allow-scripts`, and the player never relaxes that. rrweb itself refuses to render into an
  unsandboxed document.
- **Canvas replays under the same sandbox.** Canvas events are applied by the player through
  rrweb's `canvasMutation`, so recorded canvases draw without enabling scripts. A document that may
  not run scripts does not paint canvases, so the player also copies each drawn canvas into the
  element's CSS background, where it is shown. Canvases that were never drawn on keep a hatched
  placeholder.
- **Remote content is not fetched.** The sandbox does not stop network requests, so the player
  rewrites the events before rrweb sees them. See below.
- **Nothing is masked here.** Masking and blocking are the recorder's job; the player shows what
  was recorded.

### Remote content

Every URL in the recording that would make the browser fetch something is removed before it reaches
rrweb: image, media, stylesheet, frame and object sources, `srcset`, CSS `url()`, `@import` and
`image-set()`, SVG references, `<meta http-equiv="refresh">`, and the rrweb-specific `rr_dataURL`.
Elements stay in place so the layout is unchanged.

What survives: `blob:` URLs, `data:` URLs of images, media and fonts, links (`<a href>`), and URLs
whose origin is in `allowedRemoteOrigins`. A `data:` URL of another type, such as HTML, is removed. Relative and protocol-relative URLs are removed, because the frame has no
base address that means anything for the recording.

Allow an origin only when you trust everything it serves, for example your own CDN:

```tsx
<SessionReplayPlayer allowedRemoteOrigins={['https://cdn.example.com']} {...rest} />
```

Take the list from configuration. Never build it from recorded data.

## Fixtures

`fixtures/` holds recordings of synthetic pages, used by the stories and tests and later by the
host's tests and demo data. See [fixtures/README.md](fixtures/README.md) for what each contains and
how to regenerate them.

## Development

```bash
# Storybook
node scripts/storybook session_replay_player

# Tests
node scripts/jest --config x-pack/solutions/observability/packages/kbn-session-replay-player/jest.config.js
```

Every story has a "What is this story about?" button at the bottom left that explains what to look
at and which controls it has. Stories cover the common cases, long and slow loading, failure and retry, every unavailable state,
dense markers, canvas, hostile content, narrow and flyout layouts, and rapid mounting and
unmounting. The hostile story is the one to open with the browser's network panel visible: nothing
is requested and nothing runs.

### Layout

| Path | Contents |
|---|---|
| `src/model/` | Pure logic: player state, timeline index, skip idle, stage fit, marker layout. |
| `src/model/url_policy/` | The rewrite that removes fetching URLs from events. |
| `src/loading/` | The paging loop and the hook around it. |
| `src/rrweb/` | The only code that imports rrweb, behind a small interface the tests replace. |
| `src/components/` | Stage, controls, timeline and state prompts. |
| `src/thumbnail/` | The thumbnail component and the snapshot it is drawn from. |
| `src/session_replay_player.tsx` | Puts them together. |

rrweb is imported from `src/rrweb/load_rrweb.ts`, and rrweb-snapshot (thumbnails) from
`src/thumbnail/rebuild_thumbnail.ts`; an ESLint rule stops any other package in the repository from
importing either.

## Annotations

A recorder can flag moments with rrweb's `record.addAnnotation()`, which writes an annotation event
(rrweb event type 8) into the recording. The player reads them from the events it loads, so a host
passes nothing extra:

- `{ type: 'timelineMarker', text }` becomes a marker of kind `annotation` on the timeline, merged
  with the host's `markers`. Unless `markerStyles.annotation` says otherwise it is drawn as a flag
  above the seekbar. `deriveAnnotationMarkers(events)` and `deriveReplayMarkers(events)` build the
  same markers for hosts that lay out their own timeline.
- `{ type: 'caption', text }` shows `text` as a caption over the lower part of the recording while
  playback is at or past it, until a caption annotation with `text: null` or `false` clears it.
  Seeking replays the annotations before the target, so the caption always matches the position.

The annotation text is rendered as plain text.
