/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationUsageResponse } from '../../../../common/types/usage';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import type { ApplicationSearch } from '../../application_tab_route';
import { USAGE_SEARCH_SPAN_NAME } from '../constants';
import { usageSearch, type UsageSearchOptions } from './search_request';
import { toUsage } from './to_usage';

/**
 * What users load and do in one EDOT Browser application, for the Overview's panels and the
 * frustration page, with its environments for the picker. The segments (countries and the vitals
 * of each breakdown row) are the Overview's alone: `withSegments`.
 */
export const getOtelUsage = async ({
  esClient,
  ...searchParams
}: ApplicationSearch & UsageSearchOptions): Promise<ApplicationUsageResponse> => {
  const { aggregations } = await esClient.search(USAGE_SEARCH_SPAN_NAME, usageSearch(searchParams));
  return {
    serviceName: searchParams.serviceName,
    ...toUsage(aggregations),
    environments: sortEnvironments(pickerEnvironments(aggregations)),
  };
};
