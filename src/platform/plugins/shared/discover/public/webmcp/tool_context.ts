/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Query, TimeRange } from '@kbn/es-query';
import { isOfAggregateQueryType } from '@kbn/es-query';
import type { FetchStatus } from '../application/types';
import type { DiscoverDataStateContainer } from '../application/main/state_management/discover_data_state_container';

/**
 * What the WebMCP tools can see of the current Discover tab. The hook that
 * registers the tools supplies a `snapshot()` reading live state; tests
 * supply a fake. Nothing here imports React or the store.
 */
export interface DiscoverToolSnapshot {
  tabId: string;
  query: Query | AggregateQuery | undefined;
  timeRange: TimeRange | undefined;
  fetchStatus: FetchStatus;
}

/** The slice of the tab's data-state container the query tool observes (R5). */
export type DiscoverToolData = Pick<DiscoverDataStateContainer, 'getAbortController' | 'data$'>;

export interface DiscoverToolContext {
  /** `undefined` when there is no active tab to read. */
  snapshot: () => DiscoverToolSnapshot | undefined;
  /** The active tab's data container; `undefined` when there is no active tab. */
  data: () => DiscoverToolData | undefined;
  /**
   * Replace the active tab's ES|QL query and start a fetch, the way the
   * search bar's submit does. The tool marks its effect as applied here.
   */
  runEsql: (esql: string) => void;
  /**
   * Open a new Discover tab in ES|QL mode with the given query and time
   * range, the way "New tab" plus a query submit would. The new tab becomes
   * the active one.
   */
  openEsqlTab: (esql: string, timeRange: TimeRange) => void;
  /** Set the time filter, the way the time picker's update does; Discover refetches on its own. */
  setTimeRange: (timeRange: TimeRange) => void;
}

export type DiscoverMode = 'esql' | 'dataView';

export const modeOf = (query: DiscoverToolSnapshot['query']): DiscoverMode =>
  isOfAggregateQueryType(query) ? 'esql' : 'dataView';

export const queryText = (query: DiscoverToolSnapshot['query']): string => {
  if (query === undefined) return '';
  if (isOfAggregateQueryType(query)) return query.esql;
  return typeof query.query === 'string' ? query.query : '';
};

// djb2 over 32 bits; collisions only matter for distinguishing successive
// revisions of one tab.
const hash = (text: string): string => {
  let value = 5381;
  for (let i = 0; i < text.length; i++) {
    value = (value * 33 + text.charCodeAt(i)) % 4294967296;
  }
  return value.toString(36);
};

/**
 * Opaque target token (R4): identifies the tab and the revision of the state
 * the agent observed. A later invocation presents it back and is rejected as
 * `stale_target` if the tab or revision no longer matches. Nothing in it is
 * meant to be parsed by the agent.
 */
export const encodeTarget = (snapshot: DiscoverToolSnapshot): string => {
  const revision = hash(
    JSON.stringify([
      modeOf(snapshot.query),
      queryText(snapshot.query),
      snapshot.timeRange?.from ?? '',
      snapshot.timeRange?.to ?? '',
    ])
  );
  return `${snapshot.tabId}.${revision}`;
};

export const targetMatches = (target: string, snapshot: DiscoverToolSnapshot): boolean =>
  target === encodeTarget(snapshot);
