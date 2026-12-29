/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { pick } from 'lodash';
import { decodeSessionFacets, encodeSessionFacets } from '../../common/session_facets';
import { SHARED_FILTER_NAMES } from '../utils/overview_filters_query';
import { sessionsListQueryRt, type SessionsListUrlQuery } from '../utils/sessions_list_query';
import { useOverviewFilters } from './use_overview_filters';

/** Carries the Overview's shared filters into a Sessions drilldown. */
export const useSharedFilters = () => {
  const { filters } = useOverviewFilters();

  return useCallback(
    (query: SessionsListUrlQuery = {}): SessionsListUrlQuery => {
      // A breakdown row replaces its facet, even if the original selection was encoded in `facets`.
      const inherited = SHARED_FILTER_NAMES.filter((name) => filters[name] && !(name in query));
      if (!inherited.length) {
        return query;
      }
      const { facets, ...overrides } = query;
      const shared = encodeSessionFacets({
        ...pick(filters, inherited),
        ...decodeSessionFacets({ facets }),
      });
      return sessionsListQueryRt.is(shared) ? { ...shared, ...overrides } : query;
    },
    [filters]
  );
};
