/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ERROR_FILTER_NAMES } from '../../../../common/tab_facets';
import type { ApplicationErrorsResponse } from '../../../../common/types/errors';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { toTabFilterOptions } from '../../../lib/otel/tab_filters';
import type { ApplicationSearch } from '../../application_tab_route';
import { ERRORS_SEARCH_SPAN_NAME } from '../constants';
import { errorsSearch } from './search_request';
import { toHasMoreErrors, toJsErrors } from './to_js_errors';

/** The JS errors of one EDOT Browser application, for its Errors tab. */
export const getOtelErrors = async ({
  esClient,
  ...searchParams
}: ApplicationSearch & { includeFilterOptions?: boolean }): Promise<ApplicationErrorsResponse> => {
  const { aggregations } = await esClient.search(
    ERRORS_SEARCH_SPAN_NAME,
    errorsSearch(searchParams)
  );
  return {
    serviceName: searchParams.serviceName,
    errors: toJsErrors(aggregations),
    hasMoreErrors: toHasMoreErrors(aggregations),
    ...(searchParams.includeFilterOptions
      ? { filterOptions: toTabFilterOptions(ERROR_FILTER_NAMES, aggregations?.filterOptions) }
      : {}),
    environments: sortEnvironments(pickerEnvironments(aggregations)),
  };
};
