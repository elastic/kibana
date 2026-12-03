/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SessionPageVisit,
  SessionSummary,
  SessionTimelineEvent,
} from '../../../../common/sessions';
import { UNKNOWN_PAGE } from '../../../labels';

export interface WaterfallSegment {
  /** Index in the page visits. */
  index: number;
  page: string;
  /** Start and width, in percent of the session. */
  offsetPercent: number;
  widthPercent: number;
}

export interface WaterfallMarker {
  offsetPercent: number;
  event: SessionTimelineEvent;
}

export interface SessionWaterfallLayout {
  totalMs: number;
  segments: WaterfallSegment[];
  errorMarkers: WaterfallMarker[];
  frustrationMarkers: WaterfallMarker[];
}

const percentOf = (ms: number, totalMs: number): number =>
  Math.min(100, Math.max(0, (ms / totalMs) * 100));

const markersOf = (
  timeline: SessionTimelineEvent[],
  kind: SessionTimelineEvent['kind'],
  totalMs: number
): WaterfallMarker[] =>
  timeline
    .filter((event) => event.kind === kind)
    .map((event) => ({ offsetPercent: percentOf(event.offsetMs, totalMs), event }));

/**
 * Places each page visit on a bar spanning the whole session, proportionally to when it started and
 * how long it lasted, with a marker at each error and each frustration signal. The bar spans the
 * summary's duration, or longer when the raw events, which can be newer than the summary, run past
 * it.
 */
export const layoutWaterfall = (
  session: Pick<SessionSummary, 'startTime' | 'durationMs'>,
  pageVisits: SessionPageVisit[],
  markers: SessionTimelineEvent[]
): SessionWaterfallLayout => {
  const startMs = Date.parse(session.startTime);
  const visitEnds = pageVisits.map(({ endTime }) => Date.parse(endTime) - startMs);
  const totalMs = Math.max(
    1,
    session.durationMs,
    ...visitEnds.filter(Number.isFinite),
    ...markers.map(({ offsetMs }) => offsetMs)
  );

  return {
    totalMs,
    segments: pageVisits.map((visit, index) => {
      const offsetMs = Date.parse(visit.startTime) - startMs;
      const offsetPercent = percentOf(Number.isFinite(offsetMs) ? offsetMs : 0, totalMs);
      return {
        index,
        page: visit.page ?? UNKNOWN_PAGE,
        offsetPercent,
        widthPercent: Math.min(100 - offsetPercent, percentOf(visit.durationMs, totalMs)),
      };
    }),
    errorMarkers: markersOf(markers, 'error', totalMs),
    frustrationMarkers: markersOf(markers, 'frustration', totalMs),
  };
};

/**
 * The visit at a position on the waterfall, in percent of the session: the last one that started
 * at or before it, so a click in a gap between visits, or past the last, lands on the visit
 * before. Before the first visit it is the first. Null when there are no visits.
 */
export const visitIndexAtPercent = (
  segments: Array<Pick<WaterfallSegment, 'index' | 'offsetPercent'>>,
  percent: number
): number | null => {
  if (segments.length === 0 || !Number.isFinite(percent)) {
    return null;
  }
  const position = segments.findLastIndex((segment) => segment.offsetPercent <= percent);
  return segments[Math.max(0, position)].index;
};

/** An offset into the session as minutes and seconds, e.g. `2:05`. */
export const formatOffset = (offsetMs: number): string => {
  const totalSeconds = Math.max(0, Math.floor(offsetMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`;
};
