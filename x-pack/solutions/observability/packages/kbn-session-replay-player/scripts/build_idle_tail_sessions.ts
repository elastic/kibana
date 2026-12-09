/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface TimedEvent {
  type: number;
  timestamp: number;
  data: unknown;
}

const SESSION_MS = 60_000;
/** The last third of the session has no user activity. */
const ACTIVE_END_MS = (SESSION_MS * 2) / 3;
/** Where the checkout page starts in the stretched session. */
const SECOND_PAGE_AT_MS = 20_000;
/** The checkout flow is idle between its two bursts of activity; anything after this is the second. */
const SOURCE_QUIET_FROM_MS = 5_000;
const POINTER_MOVE_EVERY_MS = 2_500;
/** Elements of the two pages, which the added clicks land on. */
const FIRST_PAGE_NODE_IDS = [40, 58];
const SECOND_PAGE_NODE_IDS = [21, 25, 31];

interface Viewport {
  width: number;
  height: number;
}

const isViewport = (value: unknown): value is Viewport =>
  typeof value === 'object' &&
  value !== null &&
  'width' in value &&
  typeof value.width === 'number' &&
  'height' in value &&
  typeof value.height === 'number';

export interface IdleTailOptions {
  /** When the person clicks, as offsets from the start, within the first two thirds. */
  clickOffsetsMs: readonly number[];
  /** Page changes on top of the checkout flow's own two. */
  pageChanges?: ReadonlyArray<{ offsetMs: number; href: string }>;
}

/**
 * Stretches the checkout flow over a minute and fills the first two thirds with the activity a
 * person produces: pointer moves, clicks and page changes. The last third holds only a non-user end
 * event, so it is inactive and the timeline paints it so.
 */
export const buildIdleTailSession = (
  events: readonly TimedEvent[],
  { clickOffsetsMs, pageChanges = [] }: IdleTailOptions
): TimedEvent[] => {
  const recorded = events.filter((event) => event.type !== 99);
  const first = recorded[0].timestamp;
  const secondBurstAt = recorded.find(
    (event) => event.timestamp - first >= SOURCE_QUIET_FROM_MS
  )?.timestamp;
  const shiftMs = secondBurstAt === undefined ? 0 : SECOND_PAGE_AT_MS - (secondBurstAt - first);
  const stretched = recorded.map((event) =>
    secondBurstAt !== undefined && event.timestamp >= secondBurstAt
      ? { ...event, timestamp: event.timestamp + shiftMs }
      : event
  );

  const added: TimedEvent[] = [];
  for (
    let offset = POINTER_MOVE_EVERY_MS;
    offset <= ACTIVE_END_MS;
    offset += POINTER_MOVE_EVERY_MS
  ) {
    added.push({
      type: 3,
      timestamp: first + offset,
      data: { source: 1, positions: [{ x: 120 + offset / 100, y: 200, id: 1, timeOffset: 0 }] },
    });
  }
  clickOffsetsMs.forEach((offset, position) => {
    const nodeIds = offset < SECOND_PAGE_AT_MS ? FIRST_PAGE_NODE_IDS : SECOND_PAGE_NODE_IDS;
    added.push({
      type: 3,
      timestamp: first + offset,
      data: { source: 2, type: 2, id: nodeIds[position % nodeIds.length], x: 160, y: 220 },
    });
  });
  const meta = recorded.find((event) => event.type === 4);
  if (meta && isViewport(meta.data)) {
    const { width, height } = meta.data;
    pageChanges.forEach(({ offsetMs, href }) => {
      added.push({ type: 4, timestamp: first + offsetMs, data: { href, width, height } });
    });
  }
  added.push({ type: 5, timestamp: first + SESSION_MS, data: { tag: 'session-end', payload: {} } });

  return [...stretched, ...added].sort((a, b) => a.timestamp - b.timestamp);
};

/** A spread of clicks and page changes, some close enough to merge. */
export const buildVariedSession = (events: readonly TimedEvent[]): TimedEvent[] =>
  buildIdleTailSession(events, {
    clickOffsetsMs: [
      2_000, 3_500, 3_600, 6_000, 8_000, 8_050, 8_100, 12_000, 15_000, 18_500, 21_000, 24_000,
      24_300, 27_000, 30_000, 33_500, 36_000, 39_000,
    ],
    pageChanges: [
      { offsetMs: 9_000, href: 'https://shop.example/cart.html' },
      { offsetMs: 33_000, href: 'https://shop.example/confirmation.html' },
    ],
  });

const DENSE_CLICK_COUNT = 300;

/** More clicks than the timeline has room for. */
export const buildDenseSession = (events: readonly TimedEvent[]): TimedEvent[] =>
  buildIdleTailSession(events, {
    clickOffsetsMs: Array.from(
      { length: DENSE_CLICK_COUNT },
      (_, position) => 500 + Math.round((38_000 * position) / DENSE_CLICK_COUNT)
    ),
  });
