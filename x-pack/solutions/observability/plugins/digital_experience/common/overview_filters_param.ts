/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFiltersParam, FILTERS_PARAM_MAX_LENGTH } from './filters_param';
import { OVERVIEW_FILTER_MAX_LENGTHS, OVERVIEW_FILTER_NAMES } from './overview_filters';

/** The Overview's filters as one `filters` param, Kibana filters as rison (see `filters_param.ts`). */
export const overviewFiltersParam = createFiltersParam({
  names: OVERVIEW_FILTER_NAMES,
  maxLengths: OVERVIEW_FILTER_MAX_LENGTHS,
  pageName: 'Overview',
});

export const OVERVIEW_FILTERS_PARAM_MAX_LENGTH = FILTERS_PARAM_MAX_LENGTH;

export const {
  toKibanaFilters,
  encode: encodeOverviewFilters,
  parse: parseOverviewFiltersParam,
  issue: overviewFiltersParamIssue,
  read: readOverviewFilters,
  omit: omitOverviewFilters,
} = overviewFiltersParam;
