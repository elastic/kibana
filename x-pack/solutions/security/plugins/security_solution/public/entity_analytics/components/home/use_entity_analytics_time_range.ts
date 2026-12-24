/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { useKibana } from '../../../common/lib/kibana';
import {
  ENTITY_ANALYTICS_URL_PARAMS,
  useEntityAnalyticsUrlState,
  type EntityAnalyticsUrlStateResult,
} from './entities_grid/hooks/use_entity_analytics_url_state';
import { isOneOf } from './entities_grid/common';
import { TIME_RANGE_OPTIONS } from './queries/time_range';

export const ENTITY_ANALYTICS_TIME_RANGE_STORAGE_KEY = 'securitySolution.entityAnalytics.timeRange';

/**
 * The range every Entity Analytics page reads. The URL wins; without a valid `eaTimeRange` (e.g.
 * after a side-nav click, which drops it) the last range chosen in this session is restored, then
 * the default. The restore runs once, when the page mounts: restoring on every URL change would
 * also override Back, which returns to an entry that has no param.
 */
export const useEntityAnalyticsTimeRange = (): Pick<
  EntityAnalyticsUrlStateResult,
  'timeRange' | 'setTimeRange'
> => {
  const { timeRange, setTimeRange } = useEntityAnalyticsUrlState();
  const { search } = useLocation();
  const history = useHistory();
  const { sessionStorage } = useKibana().services;

  const isInUrl = isOneOf(
    TIME_RANGE_OPTIONS,
    new URLSearchParams(search).get(ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE)
  );

  const hasMountedRef = useRef(false);
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      if (!isInUrl) {
        const stored = sessionStorage.get(ENTITY_ANALYTICS_TIME_RANGE_STORAGE_KEY);
        if (isOneOf(TIME_RANGE_OPTIONS, stored)) {
          const params = new URLSearchParams(history.location.search);
          params.set(ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE, stored);
          // The range is stored again by the run this URL change triggers.
          history.replace({ ...history.location, search: params.toString() });
          return;
        }
      }
    }
    // Storage follows the range being shown, including the default after Back.
    sessionStorage.set(ENTITY_ANALYTICS_TIME_RANGE_STORAGE_KEY, timeRange);
  }, [isInUrl, timeRange, history, sessionStorage]);

  return { timeRange, setTimeRange };
};
