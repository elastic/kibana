/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import type { AppStartStats } from './app_starts';
import type { RESULT_COLUMNS } from './fields';
import { mobileColumn } from './fields';
import type { FreezeSessionsRow } from './freezes';

export const TOP_RELEASES = 5;

/** Sessions a release needs in the range to show crash and error rates. */
export const MIN_RELEASE_SESSIONS = 100;

/** Sessions a time bucket needs to draw crash and error rates. */
export const MIN_BUCKET_SESSIONS = 10;

/** A release first seen this soon after the application's first session is its launch, not a rollout. */
export const RELEASE_MARKER_MIN_GAP_MS = 24 * 60 * 60 * 1000;

/** Empty, so no real release can collide with it: `withRelease` drops empty ones. */
export const OTHER_RELEASE_KEY = '';

/** Documents with a non-empty release. */
export const withRelease = (query: ComposerQuery): ComposerQuery =>
  query.pipe`WHERE ${mobileColumn('serviceVersion')} IS NOT NULL AND ${mobileColumn(
    'serviceVersion'
  )} != ""`;

/** Optional: ES|QL drops a column that is null in every row. */
interface ReleaseKpis {
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.users]?: number;
  [RESULT_COLUMNS.exceptions]?: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
  [RESULT_COLUMNS.crashedUsers]?: number;
}

export interface ReleaseStatsRow extends ReleaseKpis, AppStartStats, FreezeSessionsRow {
  [RESULT_COLUMNS.release]: string;
}

export type OtherReleaseStatsRow = ReleaseKpis & AppStartStats & FreezeSessionsRow;

export interface ReleaseSeriesRow extends Omit<
  ReleaseKpis,
  typeof RESULT_COLUMNS.users | typeof RESULT_COLUMNS.crashedUsers
> {
  [RESULT_COLUMNS.releaseGroup]: string;
  [RESULT_COLUMNS.bucket]: string;
}

/** A release with the start of its first session, and that of the application's first. */
export interface ReleaseFirstSeenRow {
  [RESULT_COLUMNS.release]: string;
  [RESULT_COLUMNS.firstSeen]: string;
  [RESULT_COLUMNS.appFirstSeen]: string;
}
