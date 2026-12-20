/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useUpdateUrlQuery } from '../../hooks/use_update_url_query';
import type { JourneyMovesSortField } from '../../utils/journey_url_query';

export type JourneyInsightsTab = 'problemPaths' | 'slowSteps' | 'moves';

/** How the Transitions table is filtered and sorted. */
export interface JourneyMovesView {
  /** Text a step's name of the move has. */
  search: string;
  /** The offset of the column its moves leave; every column when unset. */
  column?: number;
  /** The least sessions a move has; every move when unset. */
  minSessions?: number;
  /** Only the moves where sessions ended, or started for a journey that ends with its step. */
  boundaryOnly: boolean;
  /** Only the moves some of whose sessions went back to the step they were on before. */
  wentBackOnly: boolean;
  /** The nearest steps first, the busiest first of those, when unset. */
  sort?: { field: JourneyMovesSortField; direction: 'asc' | 'desc' };
}

export interface JourneyInsightsState {
  /** The tab picked; the first with something to show when unset. */
  tab?: JourneyInsightsTab;
  setTab: (tab: JourneyInsightsTab) => void;
  moves: JourneyMovesView;
  /** Changes what it is given; text typed replaces the history entry, so Back skips each key. */
  setMoves: (patch: Partial<JourneyMovesView>) => void;
}

/** The Journeys tab's Where to look state from the URL, so a reload or a link shows the same. */
export const useJourneyInsightsState = (): JourneyInsightsState => {
  const {
    query: {
      journeyInsights,
      journeyMovesSearch,
      journeyMovesColumn,
      journeyMovesMin,
      journeyMovesBoundary,
      journeyMovesWentBack,
      journeyMovesSort,
      journeyMovesSortDirection,
    },
  } = useDigitalExperienceParams('/{serviceName}/journeys');
  const updateUrlQuery = useUpdateUrlQuery();

  const moves = useMemo<JourneyMovesView>(
    () => ({
      search: journeyMovesSearch ?? '',
      column: journeyMovesColumn,
      minSessions: journeyMovesMin,
      boundaryOnly: journeyMovesBoundary === 'true',
      wentBackOnly: journeyMovesWentBack === 'true',
      sort: journeyMovesSort
        ? { field: journeyMovesSort, direction: journeyMovesSortDirection ?? 'desc' }
        : undefined,
    }),
    [
      journeyMovesSearch,
      journeyMovesColumn,
      journeyMovesMin,
      journeyMovesBoundary,
      journeyMovesWentBack,
      journeyMovesSort,
      journeyMovesSortDirection,
    ]
  );

  const setTab = useCallback(
    (tab: JourneyInsightsTab) => updateUrlQuery({ journeyInsights: tab }, { replace: true }),
    [updateUrlQuery]
  );

  const setMoves = useCallback(
    (patch: Partial<JourneyMovesView>) => {
      const next = { ...moves, ...patch };
      updateUrlQuery(
        {
          journeyMovesSearch: next.search || undefined,
          journeyMovesColumn: next.column === undefined ? undefined : String(next.column),
          journeyMovesMin:
            next.minSessions === undefined || next.minSessions <= 1
              ? undefined
              : String(next.minSessions),
          journeyMovesBoundary: next.boundaryOnly ? 'true' : undefined,
          journeyMovesWentBack: next.wentBackOnly ? 'true' : undefined,
          journeyMovesSort: next.sort?.field,
          journeyMovesSortDirection: next.sort?.direction,
        },
        { replace: 'search' in patch }
      );
    },
    [moves, updateUrlQuery]
  );

  return { tab: journeyInsights, setTab, moves, setMoves };
};
