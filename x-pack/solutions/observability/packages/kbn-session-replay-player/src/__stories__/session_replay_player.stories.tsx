/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useEffect, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiText,
} from '@elastic/eui';
import { SessionReplayPlayer } from '../..';
import type { ReplayTimeUpdateReason, SessionReplayPlayerHandle } from '../..';
import { withStoryInfo } from './story_info';
import {
  SEGMENT_CLUSTER_ICONS,
  SEGMENT_ICONS,
  SEGMENT_MARKERS_DEFAULTS,
  SEGMENT_PALETTES,
  SEGMENT_PLACEMENTS,
  SEGMENT_SHAPES,
  SEGMENT_SIZES,
  SegmentMarkersStory,
} from './segment_markers_story';
import {
  FIXTURES,
  FRAMED_PLAYER_PROPS,
  Frame,
  ReplayStory,
  markersWithError,
  markersWithErrorsAt,
  withAnnotations,
  withoutSnapshot,
} from './story_data';

const meta: Meta<typeof ReplayStory> = {
  title: 'Observability/Session replay player',
  component: ReplayStory,
  args: FRAMED_PLAYER_PROPS,
  argTypes: {
    hasBorder: { control: 'boolean' },
    borderRadius: { control: 'inline-radio', options: ['none', 'm'] },
    togglePlaybackOnClick: {
      control: 'boolean',
      description:
        'Clicking the recording plays or pauses it, with a translucent icon as feedback.',
    },
  },
  parameters: {
    docs: {
      description: {
        component:
          'Plays a recorded session. The host supplies the recording through a paging loader and ' +
          "decides which unavailable state applies. Recorded pages render in rrweb's sandboxed frame " +
          'without script execution, and remote content is neutralised unless its origin is allowed.',
      },
    },
  },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
    withStoryInfo,
  ],
};

export default meta;

type Story = StoryObj<typeof ReplayStory>;

export const Default: Story = {
  args: { events: FIXTURES.checkoutFlow, withMeta: true },
};

export const WithHostMarkers: Story = {
  args: {
    events: FIXTURES.checkoutFlow,
    markers: markersWithError(FIXTURES.checkoutFlow),
    withMeta: true,
  },
};

export const WithAnnotations: Story = {
  args: {
    events: withAnnotations(FIXTURES.checkoutFlow, [
      { offsetMs: 2_000, data: { type: 'timelineMarker', text: 'Rage click on Pay now' } },
      { offsetMs: 3_000, data: { type: 'caption', text: 'Payment API returned 502' } },
      { offsetMs: 6_000, data: { type: 'caption', text: null } },
      { offsetMs: 8_000, data: { type: 'timelineMarker', text: 'Payment succeeded' } },
    ]),
    withMeta: true,
  },
  parameters: {
    docs: {
      description: {
        story:
          'A recording whose recorder called addAnnotation. Timeline-marker annotations appear ' +
          'as flags above the seekbar; caption annotations show over the recording while the ' +
          'playhead is between the caption and the annotation that clears it.',
      },
    },
  },
};

export const MarkersAndInactivity: Story = {
  args: {
    events: FIXTURES.idleTailVaried,
    markers: markersWithErrorsAt(FIXTURES.idleTailVaried, [
      { offsetMs: 6_000, label: 'TypeError: cannot read properties of undefined' },
      { offsetMs: 24_300, label: 'POST /api/orders 500' },
    ]),
    withMeta: true,
  },
  parameters: {
    docs: {
      description: {
        story:
          'A one-minute session with activity through the first two thirds and nothing in the ' +
          'last third. Every marker is backed by an event in the recording: clicks and page ' +
          'changes are recorded events, and the errors sit on the clicks that caused them. ' +
          'Markers close together merge into one wider tick of the most important kind.',
      },
    },
  },
};

export const SegmentMarkers: StoryObj<typeof SegmentMarkersStory> = {
  render: (args) => <SegmentMarkersStory {...args} />,
  args: { ...SEGMENT_MARKERS_DEFAULTS, ...FRAMED_PLAYER_PROPS },
  argTypes: {
    splitsLine: {
      control: 'boolean',
      description: 'Each page starts a new segment of the seekbar.',
    },
    breakOffsetPx: {
      control: { type: 'number', min: 0, max: 8, step: 1 },
      description: 'Pixels cut from each side of a break. 0 leaves no gap.',
    },
    placement: {
      control: 'inline-radio',
      options: SEGMENT_PLACEMENTS,
      description: 'Where the page markers sit: below or above the seekbar, or behind it.',
    },
    placementOffsetPx: {
      control: { type: 'number', min: 0, max: 32, step: 1 },
      description: 'Pixels between the seekbar and the page markers; not used behind it.',
    },
    shape: {
      control: 'inline-radio',
      options: SEGMENT_SHAPES,
      description: 'Square dot, round dot, or thin tick. An icon replaces it.',
    },
    size: {
      control: 'inline-radio',
      options: SEGMENT_SIZES,
      description:
        'Size of the page markers: the width of a tick, the size of a dot, or of an icon.',
    },
    eventPlacement: {
      control: 'inline-radio',
      options: SEGMENT_PLACEMENTS,
      description: 'Where the clicks and the error sit.',
    },
    eventPlacementOffsetPx: {
      control: { type: 'number', min: 0, max: 32, step: 1 },
      description: 'Pixels between the seekbar and the clicks and the error.',
    },
    eventSize: {
      control: 'inline-radio',
      options: SEGMENT_SIZES,
      description: 'Size of the clicks and the error.',
    },
    eventShape: { control: 'inline-radio', options: SEGMENT_SHAPES },
    palette: {
      control: 'select',
      options: Object.keys(SEGMENT_PALETTES),
      description: 'Colours handed to the pages in order, repeating when they run out.',
    },
    color: { control: 'color', description: 'Solid colour, used when there is no palette.' },
    icon: { control: 'select', options: SEGMENT_ICONS },
    clusterIcon: {
      control: 'select',
      options: SEGMENT_CLUSTER_ICONS,
      description: 'Choose none to draw a merged marker with the icon of a single one.',
    },
    clusterColor: {
      control: 'color',
      description: 'Colour of merged markers. Empty uses the last colour of the palette.',
    },
    hasBorder: { control: 'boolean' },
    borderRadius: { control: 'inline-radio', options: ['none', 'm'] },
  },
  parameters: {
    docs: {
      description: {
        story:
          'Important events can be styled to break the seekbar into segments, or to take their ' +
          'colours from a palette. Shown here as the timeline of a session details page: a ' +
          'segment for each page, coloured as the page is in the session timeline, with its ' +
          'document icon beneath the line in the same colour. The recording changes page at ' +
          'every break. Markers sit below the seekbar by default and can be placed above or ' +
          'behind it, or drawn as squares, round dots, ticks or icons. Markers of one kind that ' +
          'follow each other closely merge into one cluster. ' +
          'The controls change the styles a host passes in `markerStyles`.',
      },
    },
  },
};

export const WithoutClickToToggle: Story = {
  args: { events: FIXTURES.checkoutFlow, withMeta: true, togglePlaybackOnClick: false },
  parameters: {
    docs: {
      description: {
        story:
          'Clicking the recording plays and pauses it by default, with a translucent play or ' +
          'pause icon that fades over it. `togglePlaybackOnClick={false}` leaves the recording ' +
          'unclickable, so only the controls change playback.',
      },
    },
  },
};

export const WithHostActions: Story = {
  args: {
    events: FIXTURES.checkoutFlow,
    withMeta: true,
    rewindMs: 10_000,
    actions: (
      <EuiButtonEmpty
        data-test-subj="kbnSessionReplayPlayerCopyLinkButton"
        size="s"
        color="text"
        iconType="link"
      >
        Copy link
      </EuiButtonEmpty>
    ),
  },
  parameters: {
    docs: {
      description: {
        story:
          'A host adds its own control after the clock through `actions` and changes how far the ' +
          'back button jumps through `rewindMs`.',
      },
    },
  },
};

export const DenseMarkers: Story = {
  args: {
    events: FIXTURES.idleTailDense,
    markers: markersWithErrorsAt(FIXTURES.idleTailDense, [
      { offsetMs: 5_567, label: 'TypeError: cannot read properties of undefined' },
      { offsetMs: 23_300, label: 'POST /api/orders 500' },
    ]),
    withMeta: true,
  },
  parameters: {
    docs: {
      description: {
        story:
          'Three hundred recorded clicks in the first two thirds of a session, and nothing in the ' +
          'last third. Markers closer than 8 pixels merge into one; the merged marker shows the ' +
          'most important kind it holds, so an error is never hidden.',
      },
    },
  },
};

export const LongSession: Story = {
  args: { events: FIXTURES.longSession, loader: { pageSize: 5_000 }, withMeta: true },
  parameters: {
    docs: {
      description: {
        story:
          'About two hours of recording. Turn on Skip inactivity to jump over stretches without user activity.',
      },
    },
  },
};

export const ProgressiveLoading: Story = {
  args: {
    events: FIXTURES.checkoutFlow,
    loader: { pageSize: 8, latencyMs: 300 },
    withMeta: true,
  },
  parameters: {
    docs: {
      description: {
        story:
          'Pages arrive slowly. Playback starts once enough has loaded; seek ahead to see the ' +
          'player wait for the part you asked for.',
      },
    },
  },
};

export const LoaderFailureAndRetry: Story = {
  args: {
    events: FIXTURES.checkoutFlow,
    loader: { pageSize: 8, latencyMs: 100, failOnRequests: [2] },
    withMeta: true,
  },
};

export const FirstPageFailure: Story = {
  args: { events: FIXTURES.checkoutFlow, loader: { pageSize: 50, failOnRequests: [0] } },
};

const unavailable = (reason: 'noRecording' | 'sampledOut' | 'pastRetention'): Story => ({
  render: () => (
    <Suspense fallback={null}>
      <SessionReplayPlayer
        sessionId={reason}
        recording={{ status: 'unavailable', reason }}
        {...FRAMED_PLAYER_PROPS}
      />
    </Suspense>
  ),
});

export const NoRecording: Story = unavailable('noRecording');
export const SampledOut: Story = unavailable('sampledOut');
export const PastRetention: Story = unavailable('pastRetention');

export const NoRecordingWithAction: Story = {
  render: () => (
    <Suspense fallback={null}>
      <SessionReplayPlayer
        sessionId="with-action"
        {...FRAMED_PLAYER_PROPS}
        recording={{
          status: 'unavailable',
          reason: 'noRecording',
          action: (
            <EuiButton
              data-test-subj="kbnSessionReplayPlayerNoRecordingWithActionBackToTheSessionButton"
              size="s"
            >
              Back to the session
            </EuiButton>
          ),
        }}
      />
    </Suspense>
  ),
};

export const IncompleteRecording: Story = {
  args: { events: withoutSnapshot(FIXTURES.checkoutFlow) },
};

export const FocusAndMaskedInput: Story = {
  args: { events: FIXTURES.focusAndInput, withMeta: true },
};

export const HostileContent: Story = {
  args: { events: FIXTURES.hostileContent, withMeta: true },
  parameters: {
    docs: {
      description: {
        story:
          'A recorded page that tries to run script and to fetch remote content, followed by ' +
          'hand-built events that try every other path. Nothing runs and nothing is requested: ' +
          'open the browser network panel to check.',
      },
    },
  },
};

export const CanvasImages: Story = {
  args: { events: FIXTURES.canvasChart, withMeta: true },
  parameters: {
    docs: {
      description: {
        story:
          'Canvas recorded as images. They render while playing; seeking without playing shows ' +
          'the hatched placeholder.',
      },
    },
  },
};

export const CanvasDrawingCommands: Story = {
  args: { events: FIXTURES.canvasCommands, withMeta: true },
};

export const InNarrowPanel: Story = {
  args: { events: FIXTURES.checkoutFlow, withMeta: true },
  decorators: [
    (Story) => (
      <Frame width={320} height={240}>
        <Story />
      </Frame>
    ),
  ],
};

const InFlyoutStory = () => {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <>
      <EuiButton
        data-test-subj="kbnSessionReplayPlayerInFlyoutStoryOpenTheFlyoutButton"
        onClick={() => setIsOpen(true)}
      >
        Open the flyout
      </EuiButton>
      {isOpen && (
        <EuiFlyout onClose={() => setIsOpen(false)} size="s" aria-label="Session replay">
          <EuiFlyoutBody>
            <Frame height={480}>
              <ReplayStory events={FIXTURES.checkoutFlow} withMeta />
            </Frame>
          </EuiFlyoutBody>
        </EuiFlyout>
      )}
    </>
  );
};

export const InFlyout: Story = { render: () => <InFlyoutStory /> };

const DeepLinkAndExternalSeekStory = () => {
  const handle = useRef<SessionReplayPlayerHandle>(null);
  const [updates, setUpdates] = useState<string[]>([]);
  const onTimeUpdate = (offsetMs: number, reason: ReplayTimeUpdateReason) =>
    setUpdates((previous) => [`${reason} at ${offsetMs} ms`, ...previous].slice(0, 6));
  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false} style={{ height: '100%' }}>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="kbnSessionReplayPlayerDeepLinkAndExternalSeekStorySeekTo010Button"
              size="s"
              onClick={() => handle.current?.seek(10_000)}
            >
              Seek to 0:10
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="kbnSessionReplayPlayerDeepLinkAndExternalSeekStoryPlayButton"
              size="s"
              onClick={() => handle.current?.play()}
            >
              Play
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="kbnSessionReplayPlayerDeepLinkAndExternalSeekStoryPauseButton"
              size="s"
              onClick={() => handle.current?.pause()}
            >
              Pause
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="kbnSessionReplayPlayerDeepLinkAndExternalSeekStoryReadPositionButton"
              size="s"
              onClick={() =>
                setUpdates((previous) => [
                  `position ${handle.current?.getCurrentOffsetMs()} ms`,
                  ...previous,
                ])
              }
            >
              Read position
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiText size="xs" data-test-subj="storyUpdates">
          {updates.join(' · ')}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem>
        <ReplayStory
          ref={handle}
          events={FIXTURES.checkoutFlow}
          withMeta
          initialOffsetMs={5_000}
          onTimeUpdate={onTimeUpdate}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const DeepLinkAndExternalSeek: Story = { render: () => <DeepLinkAndExternalSeekStory /> };

const MountUnmountStressStory = () => {
  const [mounted, setMounted] = useState(true);
  const [rounds, setRounds] = useState(0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const timer = setInterval(() => {
      setMounted((current) => !current);
      setRounds((count) => count + 1);
    }, 150);
    return () => clearInterval(timer);
  }, [running]);

  return (
    <>
      <EuiButton
        data-test-subj="kbnSessionReplayPlayerMountUnmountStressStoryButton"
        size="s"
        onClick={() => setRunning((current) => !current)}
      >
        {running ? 'Stop' : 'Mount and unmount quickly'}
      </EuiButton>
      <EuiText size="xs">Rounds: {rounds}</EuiText>
      <Frame height={420}>
        {mounted && <ReplayStory events={FIXTURES.checkoutFlow} withMeta />}
      </Frame>
    </>
  );
};

export const MountUnmountStress: Story = { render: () => <MountUnmountStressStory /> };
