/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo } from 'react';
import type { History } from 'history';
import { useHistory } from 'react-router-dom';
import { isUndefined, omit, omitBy, pick } from 'lodash';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { useApmParams } from '../../../../hooks/use_apm_params';
import { fromQuery, isInactiveHistoryError, toQuery } from '../../../shared/links/url_helpers';
import {
  LATENCY_MAP_QUERY_KEYS,
  NO_LATENCY_MAP_STATE,
  clipSelectionToRange,
  isSelectionInRange,
  parseLatencyMapQuery,
  toLatencyMapQuery,
} from './latency_map_query';
import type { LatencyMapState } from './latency_map_query';

/** The map's state as the URL has it now: two writes of one event must not undo each other. */
const readState = (history: History): LatencyMapState => {
  const query = toQuery(history.location.search);
  return parseLatencyMapQuery(pick(query, LATENCY_MAP_QUERY_KEYS));
};

const writeState = (history: History, method: 'push' | 'replace', state: LatencyMapState) => {
  const search = fromQuery({
    // The rows change with the map: the table starts again from its first page.
    ...omit(toQuery(history.location.search), [...LATENCY_MAP_QUERY_KEYS, 'page']),
    // A param that is not set is left out of the URL, not written empty.
    ...omitBy(toLatencyMapQuery(state), isUndefined),
  });
  try {
    history[method]({ ...history.location, search });
  } catch (error) {
    if (!isInactiveHistoryError(error)) throw error;
  }
};

export interface UseLatencyMapState extends LatencyMapState {
  setSelection: (selection: LatencyMapSelection | undefined) => void;
  setFailedOnly: (failedOnly: boolean) => void;
}

/**
 * The latency map's selection and errors filter, kept in the URL of the Traces page: shared
 * with the link and there again after a reload. Nothing is read or written while the map is
 * not enabled. A selection the time range has moved away from is removed, and one it covers
 * in part is cut to that part.
 */
export const useLatencyMapState = ({
  enabled,
  start,
  end,
}: {
  enabled: boolean;
  start: string;
  end: string;
}): UseLatencyMapState => {
  const history = useHistory();
  const {
    query: {
      latencyMapFrom,
      latencyMapTo,
      latencyMapMinDuration,
      latencyMapMaxDuration,
      latencyMapSelectionFailedOnly,
      latencyMapFailedOnly,
    },
  } = useApmParams('/traces');

  const inUrl = useMemo(
    () =>
      enabled
        ? parseLatencyMapQuery({
            latencyMapFrom,
            latencyMapTo,
            latencyMapMinDuration,
            latencyMapMaxDuration,
            latencyMapSelectionFailedOnly,
            latencyMapFailedOnly,
          })
        : NO_LATENCY_MAP_STATE,
    [
      enabled,
      latencyMapFrom,
      latencyMapTo,
      latencyMapMinDuration,
      latencyMapMaxDuration,
      latencyMapSelectionFailedOnly,
      latencyMapFailedOnly,
    ]
  );

  const isOutOfRange = Boolean(
    inUrl.selection && !isSelectionInRange(inUrl.selection, { start, end })
  );
  // The selection as the time range covers it: what the table counts and the links open.
  const state = useMemo<LatencyMapState>(() => {
    if (isOutOfRange || !inUrl.selection) return { ...inUrl, selection: undefined };
    return { ...inUrl, selection: clipSelectionToRange(inUrl.selection, { start, end }) };
  }, [inUrl, isOutOfRange, start, end]);

  useEffect(() => {
    if (isOutOfRange) writeState(history, 'replace', { failedOnly: inUrl.failedOnly });
  }, [history, isOutOfRange, inUrl.failedOnly]);

  const setSelection = useCallback(
    (selection: LatencyMapSelection | undefined) =>
      writeState(history, 'push', { ...readState(history), selection }),
    [history]
  );
  const setFailedOnly = useCallback(
    (failedOnly: boolean) => writeState(history, 'push', { ...readState(history), failedOnly }),
    [history]
  );

  return { ...state, setSelection, setFailedOnly };
};
