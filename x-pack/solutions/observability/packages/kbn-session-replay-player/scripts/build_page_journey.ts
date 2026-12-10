/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TimedEvent } from './build_idle_tail_sessions';

const SESSION_MS = 60_000;
const POINTER_MOVE_EVERY_MS = 2_500;
const META_EVENT = 4;
const FULL_SNAPSHOT_EVENT = 2;
const INCREMENTAL_EVENT = 3;
const CUSTOM_EVENT = 5;

/** A page of the journey: the first frame recorded from it, shown from `offsetMs` on. */
export interface JourneyPage {
  /** The viewport event and full snapshot of the page. */
  frame: readonly TimedEvent[];
  offsetMs: number;
  /** The address the person is on while the page shows. */
  href: string;
}

export interface PageJourneyOptions {
  /** When the person clicks, as offsets from the start; each click lands on the page then shown. */
  clickOffsetsMs: readonly number[];
  /** The session ends here, so everything after the last activity is inactive. */
  activeUntilMs: number;
}

interface SnapshotNode {
  id?: number;
  tagName?: string;
  childNodes?: SnapshotNode[];
}

const isSnapshotNode = (value: unknown): value is SnapshotNode =>
  typeof value === 'object' && value !== null;

const nodeOfSnapshot = (data: unknown): SnapshotNode | undefined =>
  typeof data === 'object' && data !== null && 'node' in data && isSnapshotNode(data.node)
    ? data.node
    : undefined;

const CLICKABLE_TAGS = ['a', 'button'];

/** The first link or button of a page, which a click can land on; any element as a fallback. */
const clickTargetOf = (frame: readonly TimedEvent[]): number | undefined => {
  const snapshot = frame.find(({ type }) => type === FULL_SNAPSHOT_EVENT);
  const root = snapshot && nodeOfSnapshot(snapshot.data);
  if (!root) {
    return undefined;
  }
  let fallback: number | undefined;
  const queue: SnapshotNode[] = [root];
  for (let node = queue.shift(); node; node = queue.shift()) {
    if (node.id !== undefined && node.tagName !== undefined) {
      if (CLICKABLE_TAGS.includes(node.tagName)) {
        return node.id;
      }
      fallback = fallback ?? node.id;
    }
    queue.push(...(node.childNodes ?? []).filter(isSnapshotNode));
  }
  return fallback;
};

const withHref = (data: unknown, href: string): unknown =>
  typeof data === 'object' && data !== null ? { ...data, href } : data;

/**
 * A minute of one person's visit to several pages: each page is its own full snapshot at its offset,
 * so the page on screen really changes where the address does. Pointer moves and clicks fill the
 * time in between, and the last stretch holds only a non-user end event, so it is inactive.
 */
export const buildPageJourney = (
  pages: readonly JourneyPage[],
  { clickOffsetsMs, activeUntilMs }: PageJourneyOptions
): TimedEvent[] => {
  const base = pages[0].frame[0].timestamp;
  const ordered = [...pages].sort((a, b) => a.offsetMs - b.offsetMs);

  const frames = ordered.flatMap(({ frame, offsetMs, href }) => {
    const shiftMs = base + offsetMs - frame[0].timestamp;
    return frame.map((event) => ({
      ...event,
      timestamp: event.timestamp + shiftMs,
      data: event.type === META_EVENT ? withHref(event.data, href) : event.data,
    }));
  });

  const added: TimedEvent[] = [];
  for (
    let offset = POINTER_MOVE_EVERY_MS;
    offset <= activeUntilMs;
    offset += POINTER_MOVE_EVERY_MS
  ) {
    added.push({
      type: INCREMENTAL_EVENT,
      timestamp: base + offset,
      data: { source: 1, positions: [{ x: 120 + offset / 100, y: 200, id: 1, timeOffset: 0 }] },
    });
  }
  clickOffsetsMs.forEach((offset) => {
    const shown = ordered.filter((page) => page.offsetMs <= offset).pop();
    const id = shown && clickTargetOf(shown.frame);
    if (id !== undefined) {
      added.push({
        type: INCREMENTAL_EVENT,
        timestamp: base + offset,
        data: { source: 2, type: 2, id, x: 160, y: 220 },
      });
    }
  });
  added.push({
    type: CUSTOM_EVENT,
    timestamp: base + SESSION_MS,
    data: { tag: 'session-end', payload: {} },
  });

  return [...frames, ...added].sort((a, b) => a.timestamp - b.timestamp);
};

const PAGES = [
  { source: 'shop_list', offsetMs: 0, path: '/products' },
  { source: 'article', offsetMs: 11_000, path: '/guides/choosing-trail-shoes' },
  { source: 'checkout', offsetMs: 19_000, path: '/checkout' },
  { source: 'error_page', offsetMs: 25_500, path: '/checkout/error' },
  { source: 'data_table', offsetMs: 33_000, path: '/account/orders' },
  { source: 'canvas_dashboard', offsetMs: 44_000, path: '/account/insights' },
] as const;

export const PAGE_JOURNEY_SOURCES: readonly string[] = PAGES.map(({ source }) => source);

/** A shopper browses, checks out, meets an error, and then looks at their account. */
export const buildShopperJourney = (
  framesBySource: Readonly<Record<string, readonly TimedEvent[]>>
): TimedEvent[] =>
  buildPageJourney(
    PAGES.map(({ source, offsetMs, path }) => ({
      frame: framesBySource[source],
      offsetMs,
      href: `https://shop.example${path}`,
    })),
    {
      clickOffsetsMs: [
        2_000, 3_500, 3_600, 6_000, 8_000, 8_050, 8_100, 13_000, 15_000, 17_500, 21_000, 22_500,
        24_300, 27_000, 29_500, 35_000, 38_000, 41_000, 46_000,
      ],
      activeUntilMs: 40_000,
    }
  );
