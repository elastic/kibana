/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { OverviewFilterName, OverviewSearchParams } from '../../common/overview_filters';
import { overviewFiltersParam } from '../../common/overview_filters_param';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useFiltersParam, type FiltersParamState } from './use_filters_param';

/**
 * The Overview's filters from the URL's `filters` param (see `use_filters_param.ts`), and the
 * param the routes take.
 */
export const useOverviewFilters = (): Omit<FiltersParamState<OverviewFilterName>, 'param'> & {
  params: Pick<OverviewSearchParams, 'filters'>;
} => {
  const { query } = useDigitalExperienceParams('/');
  const { param, ...state } = useFiltersParam(overviewFiltersParam, 'filters', query.filters);
  const params = useMemo(() => (param ? { filters: param } : {}), [param]);
  return { ...state, params };
};
