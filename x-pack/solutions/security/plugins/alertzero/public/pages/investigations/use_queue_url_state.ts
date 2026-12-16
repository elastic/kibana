/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  parseQueueState,
  serializeQueueState,
  type QueueFilters,
  type QueueState,
} from './queue_state';

export interface QueueUrlState {
  state: QueueState;
  /** Changes search or filters and returns to the first page. */
  setFilters: (filters: Partial<QueueFilters>) => void;
  /** Changes the sort and returns to the first page. */
  setSort: (sort: Pick<QueueState, 'sortField' | 'sortOrder'>) => void;
  setPaging: (paging: Pick<QueueState, 'page' | 'perPage'>) => void;
  /** Opens a whole state, such as a view's, as a navigation so Back returns to the previous one. */
  openState: (state: QueueState) => void;
  /** The link `openState` navigates to, for a control that is also a real link. */
  getStateHref: (state: QueueState) => string;
}

/**
 * Keeps the queue's search, filters, sort and paging in the URL, so a queue is linkable and
 * survives a reload. The URL is the only copy of this state.
 *
 * Adjusting the queue replaces the history entry rather than adding one per keystroke or click;
 * opening a view pushes. Parameters the queue does not own, such as the open flyout, are kept.
 */
export const useQueueUrlState = (): QueueUrlState => {
  const history = useHistory();
  const { pathname, search } = useLocation();
  const state = useMemo(() => parseQueueState(search), [search]);

  const write = useCallback(
    (toNext: (current: QueueState) => QueueState, method: 'push' | 'replace') => {
      // Read from history rather than the render's `search`, so two updates in one tick compose.
      const { pathname: currentPathname, search: currentSearch } = history.location;
      const next = toNext(parseQueueState(currentSearch));
      history[method]({
        pathname: currentPathname,
        search: serializeQueueState(next, currentSearch),
      });
    },
    [history]
  );

  const setFilters = useCallback(
    (filters: Partial<QueueFilters>) =>
      write((current) => ({ ...current, ...filters, page: 1 }), 'replace'),
    [write]
  );
  const setSort = useCallback(
    (sort: Pick<QueueState, 'sortField' | 'sortOrder'>) =>
      write((current) => ({ ...current, ...sort, page: 1 }), 'replace'),
    [write]
  );
  const setPaging = useCallback(
    (paging: Pick<QueueState, 'page' | 'perPage'>) =>
      write((current) => ({ ...current, ...paging }), 'replace'),
    [write]
  );
  const openState = useCallback((next: QueueState) => write(() => next, 'push'), [write]);

  const getStateHref = useCallback(
    (next: QueueState) =>
      history.createHref({ pathname, search: serializeQueueState(next, search) }),
    [history, pathname, search]
  );

  return { state, setFilters, setSort, setPaging, openState, getStateHref };
};
