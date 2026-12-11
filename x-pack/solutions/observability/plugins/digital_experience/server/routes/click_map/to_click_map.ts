/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CLICK_MAP_MAX_ATTRIBUTES,
  GROUP_BY_PATTERN,
  groupByAttribute,
  type ClickMapBin,
  type ClickMapElement,
  type ClickMapPage,
} from '../../../common/click_map';

interface CountedBucket {
  key: string | number;
  doc_count: number;
}

interface CellBucket {
  key: Record<string, unknown>;
  doc_count: number;
}

interface DeviceBucket {
  key: string | number;
  key_as_string?: string;
  doc_count: number;
  sessions: { buckets: Array<{ key: string | number }> };
}

/** The clicks of one device class, with its busiest sessions. */
export interface ClickMapDevice {
  mobile: boolean;
  clicks: number;
  sessionIds: string[];
}

interface ElementBucket extends CountedBucket {
  users: { value: number };
  sessions: { value: number };
}

/** The pages by clicks, as they are listed. */
export const toPages = (buckets: CountedBucket[]): ClickMapPage[] =>
  buckets.map(({ key, doc_count: clicks }) => ({ path: String(key), clicks }));

/** The cells with at least one click on the page's grid, the busiest first. */
export const toBins = (buckets: CellBucket[]): ClickMapBin[] =>
  buckets
    .flatMap(({ key: { x, y }, doc_count: count }) =>
      typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
        ? [{ x, y, count }]
        : []
    )
    .sort((a, b) => b.count - a.count);

/** The device classes that clicked the page, the one with the most clicks first. */
export const toDevices = (buckets: DeviceBucket[]): ClickMapDevice[] =>
  buckets
    .map(({ key, key_as_string: keyAsString, doc_count: clicks, sessions }) => ({
      mobile: keyAsString === 'true' || key === 1 || key === 'true',
      clicks,
      sessionIds: sessions.buckets.map((bucket) => String(bucket.key)),
    }))
    .sort((a, b) => b.clicks - a.clicks);

/** The groups of elements that were clicked, the most clicked first. */
export const toElements = (buckets: ElementBucket[]): ClickMapElement[] =>
  buckets
    .map(({ key, doc_count: clicks, users, sessions }) => ({
      key: String(key),
      clicks,
      users: users.value,
      sessions: sessions.value,
    }))
    .sort((a, b) => b.clicks - a.clicks);

const isAttributeMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The names of the element attributes found on clicked elements, the most common first. */
export const toAttributeNames = (
  samples: unknown[],
  limit = CLICK_MAP_MAX_ATTRIBUTES
): string[] => {
  const counts = new Map<string, number>();
  samples.filter(isAttributeMap).forEach((attributes) => {
    Object.keys(attributes).forEach((name) => {
      if (GROUP_BY_PATTERN.test(groupByAttribute(name))) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    });
  });
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => name);
};
