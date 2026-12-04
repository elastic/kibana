/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import {
  MOBILE_FILTERS_URL_PARAM,
  mobileFiltersParam,
  withLegacyMobileFilters,
  type MobileFilterName,
} from '../../common/mobile/mobile_filters';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useFiltersParam, type FiltersParamState } from './use_filters_param';
import { useUpdateUrlQuery } from './use_update_url_query';

/**
 * The mobile application page's filters from the URL's `mobileFilters` param (see
 * `use_filters_param.ts`), and the param the routes take as `filters`. The OS and release of a URL
 * from before that param count already, so the first requests have them.
 */
export const useMobileFilters = (): FiltersParamState<MobileFilterName> => {
  const {
    query: { mobileFilters, osName, release },
  } = useDigitalExperienceParams('/{serviceName}');
  const raw =
    osName || release ? withLegacyMobileFilters(mobileFilters, { osName, release }) : mobileFilters;
  return useFiltersParam(mobileFiltersParam, MOBILE_FILTERS_URL_PARAM, raw);
};

/**
 * Moves the OS and release of a URL from before `mobileFilters` into it, replacing the history
 * entry, so Back doesn't return to the old URL and a filter change doesn't keep the old params.
 */
export const useLegacyMobileFiltersRedirect = (): void => {
  const {
    query: { mobileFilters, osName, release },
  } = useDigitalExperienceParams('/{serviceName}');
  const updateUrlQuery = useUpdateUrlQuery();
  const hasLegacyFilters = Boolean(osName || release);

  useEffect(() => {
    if (!hasLegacyFilters) {
      return;
    }
    updateUrlQuery(
      { [MOBILE_FILTERS_URL_PARAM]: withLegacyMobileFilters(mobileFilters, { osName, release }) },
      { replace: true, remove: ['osName', 'release'] }
    );
  }, [hasLegacyFilters, mobileFilters, osName, release, updateUrlQuery]);
};
