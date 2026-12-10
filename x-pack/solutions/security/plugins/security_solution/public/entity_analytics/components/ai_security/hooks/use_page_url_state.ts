/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  buildPageUrl,
  parsePageUrl,
  type ActivityScope,
  type ActivitySort,
  type PageTab,
  type PageUrlState,
} from '../activity/activity_scope';

/**
 * The AI security page's tab and the Activity list's scope and sort, held in the URL. A flyout opened over the page
 * and closed again, the browser's Back button, and a link from another page all land on the same state.
 */
export const usePageUrlState = () => {
  const { search } = useLocation();
  const history = useHistory();
  const state = useMemo(() => parsePageUrl(search), [search]);

  const update = useCallback(
    (patch: Partial<PageUrlState>, mode: 'push' | 'replace') => {
      const current = parsePageUrl(history.location.search);
      history[mode]({
        ...history.location,
        search: buildPageUrl(history.location.search, { ...current, ...patch }),
      });
    },
    [history]
  );

  return {
    ...state,
    /** Open a tab. A tab is a place to go back to, so it is a new history entry. Opening Activity starts from `scope`. */
    openTab: useCallback(
      (tab: PageTab, scope: ActivityScope = {}) => update({ tab, scope }, 'push'),
      [update]
    ),
    setScope: useCallback((scope: ActivityScope) => update({ scope }, 'replace'), [update]),
    setSort: useCallback((sort: ActivitySort) => update({ sort }, 'replace'), [update]),
  };
};
