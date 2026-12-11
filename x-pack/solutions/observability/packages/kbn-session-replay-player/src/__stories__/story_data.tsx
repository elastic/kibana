/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, forwardRef, useMemo } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { EventType } from '@rrweb/types';
import { SessionReplayPlayer, deriveReplayMarkers } from '../..';
import type { ReplayEvent, ReplayMarker, ReplayRecording, SessionReplayPlayerHandle } from '../..';
import { parseReplayEvents } from '../model/replay_event_guards';
import { createInMemoryLoader } from '../test_helpers/in_memory_loader';
import type { InMemoryLoaderOptions } from '../test_helpers/in_memory_loader';
import checkoutFlow from '../../fixtures/checkout_flow.json';
import longSession from '../../fixtures/long_session.json';
import focusAndInput from '../../fixtures/focus_and_input.json';
import canvasChart from '../../fixtures/canvas_chart.json';
import canvasCommands from '../../fixtures/canvas_commands.json';
import hostileContent from '../../fixtures/hostile_content.json';
import idleTailVaried from '../../fixtures/idle_tail_varied.json';
import idleTailDense from '../../fixtures/idle_tail_dense.json';
import pageJourney from '../../fixtures/page_journey.json';

export const FIXTURES = {
  checkoutFlow: parseReplayEvents(checkoutFlow),
  longSession: parseReplayEvents(longSession),
  focusAndInput: parseReplayEvents(focusAndInput),
  canvasChart: parseReplayEvents(canvasChart),
  canvasCommands: parseReplayEvents(canvasCommands),
  hostileContent: parseReplayEvents(hostileContent),
  idleTailVaried: parseReplayEvents(idleTailVaried),
  idleTailDense: parseReplayEvents(idleTailDense),
  pageJourney: parseReplayEvents(pageJourney),
} as const;

/** Events without a full snapshot, which the player cannot show. */
export const withoutSnapshot = (events: readonly ReplayEvent[]): ReplayEvent[] =>
  events.filter(({ type }) => type !== 2);

/**
 * The events with recorder annotations added at fixed offsets: marker annotations show on the
 * timeline, caption annotations over the recording (a `null` text clears the caption).
 */
export const withAnnotations = (
  events: readonly ReplayEvent[],
  annotations: ReadonlyArray<{
    offsetMs: number;
    data:
      | { type: 'timelineMarker'; text: string }
      | { type: 'caption'; text: string | null };
  }>
): ReplayEvent[] =>
  [
    ...events,
    ...annotations.map(
      ({ offsetMs, data }): ReplayEvent => ({
        type: EventType.Annotation,
        timestamp: events[0].timestamp + offsetMs,
        data,
      })
    ),
  ].sort((a, b) => a.timestamp - b.timestamp);

/** Markers an error would add on top of those derived from the events. */
export const markersWithError = (events: readonly ReplayEvent[]): ReplayMarker[] => {
  const derived = deriveReplayMarkers(events);
  const last = events[events.length - 1];
  const first = events[0];
  return [
    ...derived,
    {
      id: 'error-1',
      kind: 'error',
      timestamp: first.timestamp + (last.timestamp - first.timestamp) * 0.6,
      label: 'TypeError: cannot read properties of undefined',
    },
  ];
};

/**
 * The recording's own markers plus errors a host knows about. Each error is placed at an offset
 * where the recording has a click, because a click is what caused it.
 */
export const markersWithErrorsAt = (
  events: readonly ReplayEvent[],
  errors: ReadonlyArray<{ offsetMs: number; label: string }>
): ReplayMarker[] => [
  ...deriveReplayMarkers(events),
  ...errors.map(({ offsetMs, label }, position) => ({
    id: `error-${position}`,
    kind: 'error' as const,
    timestamp: events[0].timestamp + offsetMs,
    label,
  })),
];

export interface ReplayStoryProps extends Omit<
  ComponentProps<typeof SessionReplayPlayer>,
  'recording' | 'sessionId'
> {
  events: readonly ReplayEvent[];
  sessionId?: string;
  loader?: InMemoryLoaderOptions;
  /** Tell the player how long the recording is before it has loaded. */
  withMeta?: boolean;
  children?: ReactNode;
}

/** The player over a fixture, loaded the way a host would: page by page through a loader. */
export const ReplayStory = forwardRef<SessionReplayPlayerHandle, ReplayStoryProps>(
  function ReplayStory(
    {
      events,
      sessionId = 'story-session',
      loader = { pageSize: 1_000 },
      withMeta = false,
      ...props
    },
    ref
  ) {
    const recording = useMemo<ReplayRecording>(() => {
      const { loadEvents } = createInMemoryLoader(events, loader);
      return {
        status: 'available',
        loadEvents,
        meta: withMeta
          ? {
              startTimestamp: events[0].timestamp,
              endTimestamp: events[events.length - 1].timestamp,
            }
          : undefined,
      };
      // A new loader per mount keeps failure scenarios repeatable.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [events, withMeta]);

    return (
      <Suspense fallback={null}>
        <SessionReplayPlayer
          ref={ref}
          sessionId={sessionId}
          recording={recording}
          markers={props.markers ?? deriveReplayMarkers(events)}
          {...props}
        />
      </Suspense>
    );
  }
);

/** Gives the player the size a host would: it fills its parent. The host frames it through props. */
export const Frame = ({
  width = '100%',
  height = 640,
  children,
}: {
  width?: number | string;
  height?: number | string;
  children: ReactNode;
}) => <div style={{ width, height }}>{children}</div>;

/** What a host sets on the player to frame it as a section of a page. */
export const FRAMED_PLAYER_PROPS = { hasBorder: true, borderRadius: 'none' } as const;
