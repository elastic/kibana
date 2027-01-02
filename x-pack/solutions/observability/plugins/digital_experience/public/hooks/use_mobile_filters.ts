/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MOBILE_FILTERS_URL_PARAM,
  mobileFiltersParam,
  type MobileFilterName,
} from '../../common/mobile/mobile_filters';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useFiltersParam, type FiltersParamState } from './use_filters_param';

/**
 * The mobile application page's filters from the URL's `mobileFilters` param (see
 * `use_filters_param.ts`), and the param the routes take as `filters`.
 */
export const useMobileFilters = (): FiltersParamState<MobileFilterName> => {
  const {
    query: { mobileFilters },
  } = useDigitalExperienceParams('/{serviceName}');
  return useFiltersParam(mobileFiltersParam, MOBILE_FILTERS_URL_PARAM, mobileFilters);
};
