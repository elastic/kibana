/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionListKpiCounts, SessionListKpis } from '../../common/sessions';

export const ISSUE_TILES = ['jsErrors', 'failedRequests', 'frustration'] as const;
export type IssueTile = (typeof ISSUE_TILES)[number];
export type SessionsTileId = 'total' | IssueTile;

/** A change below this many points of share is flat: the share is shown to one decimal. */
const FLAT_POINTS = 0.05;
/** A change below this share of the previous count is flat. */
const FLAT_RELATIVE = FLAT_POINTS / 100;

export const countOfTile = (
  counts: Pick<SessionListKpis, keyof SessionListKpiCounts>,
  tile: SessionsTileId
): number => {
  switch (tile) {
    case 'jsErrors':
      return counts.sessionsWithJsErrors;
    case 'failedRequests':
      return counts.sessionsWithFailedRequests;
    case 'frustration':
      return counts.sessionsWithFrustration;
    default:
      return counts.totalSessions;
  }
};

export type TileChange =
  | { unit: 'percent'; amount: number; direction: -1 | 0 | 1 }
  | { unit: 'points'; amount: number; direction: -1 | 0 | 1 };

const directionOf = (amount: number, flatBelow: number): -1 | 0 | 1 =>
  Math.abs(amount) < flatBelow ? 0 : amount > 0 ? 1 : -1;

/**
 * How a tile moved against the previous period, for the KPIs of any list of sessions: the number
 * of sessions in percent for `'total'`, else the share of the sessions that `countOf` counts, in
 * points. `null` when there is no period to compare to.
 */
export const kpiChange = <TCounts extends { totalSessions: number }>(
  kpis: (TCounts & { previous: TCounts | null }) | undefined,
  tile: 'total' | ((counts: TCounts) => number)
): TileChange | null => {
  const { previous } = kpis ?? {};
  if (!kpis || !previous || previous.totalSessions === 0) {
    return null;
  }
  if (tile === 'total') {
    const amount = (kpis.totalSessions - previous.totalSessions) / previous.totalSessions;
    return { unit: 'percent', amount, direction: directionOf(amount, FLAT_RELATIVE) };
  }
  if (kpis.totalSessions === 0) {
    return null;
  }
  const share = tile(kpis) / kpis.totalSessions;
  const previousShare = tile(previous) / previous.totalSessions;
  const points = (share - previousShare) * 100;
  return { unit: 'points', amount: points, direction: directionOf(points, FLAT_POINTS) };
};

/** `kpiChange` of a tile of the web Sessions tab. */
export const tileChange = (
  kpis: SessionListKpis | undefined,
  tile: SessionsTileId
): TileChange | null =>
  kpiChange(kpis, tile === 'total' ? 'total' : (counts) => countOfTile(counts, tile));
