/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface StoryInfoContent {
  /** What the story is for. */
  about: string;
  /** What to look at, including logs and network activity worth checking. */
  notice: string[];
  /** Controls that belong to the story itself, beyond the player's own. */
  controls?: string[];
}

const PLAYER_CONTROLS =
  'The player has its own controls: play and pause, back five seconds, a speed menu, a skip inactivity toggle, fullscreen, and the timeline (click, drag, or use the arrow, Page Up/Down, Home and End keys). Stretches without user activity show in orange on the timeline.';

/** Keyed by Storybook story id (the part after `--`). */
export const STORY_INFO: Record<string, StoryInfoContent> = {
  default: {
    about:
      'A short checkout journey (product list to checkout form), recorded from a synthetic page and loaded through a paging loader the way a host would.',
    notice: [
      'The clock shows 0:00 / 0:11 once the first page has loaded; playing advances it and the recorded page changes.',
      'Markers on the timeline come from the events themselves: a bar for each page, a dot for each click.',
      'The recorded page is scaled to fit and stays centred when you resize the window.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'with-annotations': {
    about:
      'The checkout journey with annotations written by the recorder (rrweb addAnnotation): two timeline markers and a caption that is cleared again.',
    notice: [
      'Two flags sit above the seekbar, at 0:02 and 0:08; hover one for its text and press it to seek there.',
      'Between 0:03 and 0:06 a caption, "Payment API returned 502", shows over the lower part of the recording; seeking into that range shows it, seeking out of it removes it.',
      'Click-to-play still works through the caption, which takes no pointer events.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'markers-and-inactivity': {
    about:
      'A one-minute session with clicks, page changes and errors in the first two thirds, then no activity at all in the last third. Every marker is backed by an event in the recording.',
    notice: [
      'Single events are 1px ticks behind the bar; events close together merge into one 2px tick coloured by the most important kind (error, then page change, then click).',
      'The page icon at the start of the bar is the first page of the session, the one marker that carries an icon.',
      'The orange stretch is the last third, where nothing a person did was recorded; turn on Skip inactivity and press Play to jump over it.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'with-host-markers': {
    about:
      'The same recording with a marker a host supplied, an error at about 60% of the session.',
    notice: [
      'The red tick is the host-supplied error; pressing it jumps there. Markers sit behind the bar and never break it.',
      'Hover or focus a marker to see a popup with its kind, time and details; screen readers get the same through the marker name.',
      'The handle is solid at rest and turns hollow only while you hover it.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'segment-markers': {
    about:
      'A one-minute shopper journey styled the way a session details page would: each page starts a segment of the line in its own colour, with a document icon for the page beneath it. The recording really changes page at every break: products, a guide, checkout, an error page after a failed request, then the account pages.',
    notice: [
      'The line changes colour at every page and the icon takes the colour of its segment; the played part is solid and the part ahead is faded.',
      'A 1px gap on each side of a break separates the segments. Set Break offset to 0 for contiguous colours: the breaks are only painted, so seeking is unaffected.',
      'The clicks and the error are square dots below the seekbar, told apart by colour. Placement puts pages above or behind the seekbar and Placement offset sets how far from it, Shape sets the look of markers without an icon and Size how big they are, and Event placement, Event placement offset, Event shape and Event size do the same for clicks and the error.',
      'Pages that follow each other closely merge into one cluster in the last colour of the palette, or the Cluster color; try a larger Size to see it. Hover a marker to list what it holds and press it to seek there.',
    ],
    controls: [
      'Splits line, Break offset, Placement, Placement offset, Shape, Event placement, Event placement offset, Event shape, Event size, Palette, Color, Icon, Cluster icon and Cluster color, which change the `markerStyles` the player receives.',
      PLAYER_CONTROLS,
    ],
  },
  'without-click-to-toggle': {
    about:
      'The player with `togglePlaybackOnClick` set to false. Without it, a click on the recording plays or pauses it.',
    notice: [
      'Click the recorded page: nothing happens and the pointer stays an arrow. Playback changes only through the controls.',
      'Turn the Toggle playback on click control on to get the default back: a click then plays or pauses, and a translucent play or pause icon grows and fades out over one second. Playback changed through the controls shows no icon.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'with-host-actions': {
    about:
      'The player with a control a host added after the clock, and a longer back button interval.',
    notice: [
      '"Copy link" is host content passed through the `actions` prop; the player only gives it a place.',
      'The back button jumps ten seconds, set through the `rewindMs` prop.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'dense-markers': {
    about:
      'Three hundred recorded clicks in the first two thirds of a one-minute session, to show how markers merge when they crowd. The last third has no activity.',
    notice: [
      'Markers closer than 8 pixels merge into one; resize the window and the grouping changes.',
      'A merged marker takes the kind of the most important marker in it (error, then page, then click), so an error is never hidden behind clicks.',
      'The popup of a merged marker says how many events it holds and lists the first five.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'long-session': {
    about:
      'About two hours of recording with a full snapshot every ten minutes, loaded in large pages.',
    notice: [
      'The timeline runs to 1:52:17 and the clock switches to hours.',
      'Turn on Skip inactivity and press Play: the clock jumps over stretches without user activity longer than four seconds, which show in orange on the timeline.',
      'Seeking far ahead is quick because the whole recording is already loaded.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'progressive-loading': {
    about:
      'The recording arrives in small pages with 300 ms of latency each, as on a slow connection.',
    notice: [
      'Playback starts as soon as the first pages hold a playable start; the lighter part of the track shows what has loaded.',
      'Press End on the timeline straight away: a spinner shows while the rest loads, then playback continues from where you asked.',
      'Letting playback run into the end of what has loaded also waits instead of stopping.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'loader-failure-and-retry': {
    about: 'The third page request fails once, after the recording has already started playing.',
    notice: [
      'The recording stays playable and a notice above the controls offers "Try again".',
      'Retrying asks for the same page again: nothing is applied twice and loading carries on to the end.',
    ],
    controls: ['"Try again" in the notice.', PLAYER_CONTROLS],
  },
  'first-page-failure': {
    about: 'The very first request fails, so there is nothing to play yet.',
    notice: [
      'A full error prompt replaces the player, with the error message.',
      '"Try again" requests the first page again and the player then loads normally.',
    ],
    controls: ['"Try again" in the prompt.'],
  },
  'no-recording': {
    about: 'The host says there is no recording for this session.',
    notice: [
      'The player shows its message and does not call the loader or load rrweb: check the network panel.',
    ],
  },
  'sampled-out': {
    about: 'The host says the session was not selected for recording.',
    notice: ['Same as "No recording", with its own message. The host decides which one applies.'],
  },
  'past-retention': {
    about: 'The host says the recording is older than the retention period.',
    notice: ['Same as "No recording", with its own message. Nothing is loaded.'],
  },
  'no-recording-with-action': {
    about: 'An unavailable recording where the host adds an action under the message.',
    notice: ['The button is whatever the host passes as the action; the player only places it.'],
    controls: ['The "Back to the session" button (does nothing in this story).'],
  },
  'incomplete-recording': {
    about:
      'A recording that holds events but no full snapshot of the page, so there is nothing to show.',
    notice: ['The player says the recording is too short to play instead of failing inside rrweb.'],
  },
  'focus-and-masked-input': {
    about: 'A form with focus changes and inputs masked by the recorder.',
    notice: [
      'Typed values show as masked characters: masking happens when recording, and the player shows what was recorded.',
      'Keyboard focus stays on the controls while the recording plays; the recorded focus does not steal it.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'hostile-content': {
    about:
      'A recorded page that tries to run script and fetch remote content, followed by hand-built events that try every other route.',
    notice: [
      'Open the browser network panel first, then press Play: no request goes to evil.example.',
      'The console only reports the sandbox blocking a script ("Blocked script execution"); no script runs.',
      'The page still renders with its layout, only without the remote images, stylesheets and fonts.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'canvas-images': {
    about:
      'A sales chart drawn on a canvas, with two recorded clicks on "Last week" and "This week" that animate the bars. The canvas was recorded the way the recorder does by default: as image snapshots, about two a second.',
    notice: [
      "The bars grow, switch to last week's figures and back; the cursor moves and clicks, and the timeline shows the two clicks as dots.",
      'The chart moves in coarse steps because only about two snapshots a second were recorded.',
      'Seek with the timeline keys while paused: the chart shows the state at that moment.',
      'The page is sandboxed against scripts; the player copies each drawn canvas into its background so it can be seen.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'canvas-drawing-commands': {
    about:
      'The same chart and clicks, recorded as drawing commands instead of images: every fill and clear is a recorded event, which the player applies to the canvas itself.',
    notice: [
      'The bars animate more smoothly than in "Canvas images" because each drawing step was recorded.',
      'Seek back and forth while paused: the commands up to that moment are applied, so the chart matches the time.',
      'The page is sandboxed against scripts; replaying commands needs none.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'in-narrow-panel': {
    about: 'The player inside a 320 x 240 box, like a dashboard panel.',
    notice: [
      'The recorded page scales down to fit and the controls wrap onto two rows.',
      'The player fills its parent; the host sets the size.',
    ],
    controls: [PLAYER_CONTROLS],
  },
  'in-flyout': {
    about: 'The player inside an EUI flyout.',
    notice: [
      'Resize the browser window: the flyout and the recorded page refit.',
      'Closing the flyout unmounts the player and stops everything it started.',
    ],
    controls: ['"Open the flyout" reopens it after closing.', PLAYER_CONTROLS],
  },
  'deep-link-and-external-seek': {
    about:
      'A host driving the player from outside: it opens at 0:05 and uses the handle to seek, play, pause and read the position.',
    notice: [
      'The line under the buttons logs every time update the host receives, with its reason (playing, paused, seeked or ended).',
      'While playing, updates come at most four times a second.',
      '"Read position" asks the handle for the current offset at any moment.',
    ],
    controls: [
      'Seek to 0:10, Play, Pause and Read position buttons above the player.',
      PLAYER_CONTROLS,
    ],
  },
  'mount-unmount-stress': {
    about: 'Mounts and unmounts the player every 150 ms, to catch leaks and teardown errors.',
    notice: [
      'The round counter keeps rising and the browser console stays free of errors.',
      'Memory and the number of frames in the page should not grow while it runs.',
    ],
    controls: ['"Mount and unmount quickly" starts and stops the loop.'],
  },
  'session-list-with-thumbnails': {
    about:
      'A list of sessions with a still picture of each recording. The host fetches the first frame of a recording; the thumbnail draws it once, when it first scrolls into view.',
    notice: [
      'While a snapshot is still being fetched, a thumbnail shows a hatched placeholder; once it arrives and the thumbnail is in view, the page appears.',
      'The status line counts rows, snapshots fetched and thumbnails drawn: with a large list and slow fetches, drawn lags behind fetched, and both lag behind the rows.',
      'Drawing itself is local and takes a few milliseconds, so latency only delays the fetch; thumbnails far down the list are not drawn until you scroll to them.',
      'Each row says in a third line what its session is about. Row 8 has no recording and row 13 fails to load: both keep the placeholder.',
      'Rows 9 and 10 are the same kind of page, a sales chart on a canvas: row 9 was drawn before recording started, so its canvas has a preview; row 10 was recorded before the chart was drawn, so its canvas shows the hatched pattern.',
      'The hostile page makes no remote request.',
    ],
    controls: [
      'Rows: how many rows the list has.',
      'Fetch latency (ms): the delay of each simulated snapshot request, with some jitter. The list restarts when either control changes.',
    ],
  },
  'thumbnail-states': {
    about: 'Thumbnails side by side: no snapshot, default size and a larger size.',
    notice: [
      'Without a snapshot the thumbnail keeps the hatched placeholder.',
      'The page is scaled to fit the thumbnail and centred, never above its recorded size.',
    ],
  },
};
