/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ERROR_FILTER_NAMES } from '../../../../common/tab_facets';
import type { ApplicationErrorsResponse } from '../../../../common/types/errors';
import { runEsql } from '../../../lib/esql';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { toTabFilterOptions } from '../../../lib/otel/tab_filters';
import type { ApplicationSearch } from '../../application_tab_route';
import { ERRORS_ENVIRONMENTS_SEARCH_SPAN_NAME, ERRORS_SEARCH_SPAN_NAME } from '../constants';
import { errorsEnvironmentsSearch } from './environments_search';
import {
  errorsGroupsFilter,
  jsErrorGroupsQuery,
  jsErrorImpactQuery,
  type JsErrorGroupRow,
  type JsErrorSummaryRow,
} from './errors_query';
import { toHasMoreErrors, toJsErrors, toJsErrorSummary } from './to_js_errors';

/** The JS errors of one EDOT Browser application, for its Errors tab. */
export const getOtelErrors = async ({
  esClient,
  includeImpact,
  ...searchParams
}: ApplicationSearch & {
  includeImpact?: boolean;
  includeFilterOptions?: boolean;
}): Promise<ApplicationErrorsResponse> => {
  const { filters = {}, serviceName, start, end } = searchParams;
  const query = includeImpact ? jsErrorImpactQuery : jsErrorGroupsQuery;
  const [rows, { aggregations }] = await Promise.all([
    runEsql<JsErrorGroupRow | JsErrorSummaryRow>(
      esClient,
      ERRORS_SEARCH_SPAN_NAME,
      query(filters, searchParams),
      errorsGroupsFilter({
        ...searchParams,
        includeImpact,
        start: includeImpact ? start - (end - start) : start,
      })
    ),
    esClient.search(ERRORS_ENVIRONMENTS_SEARCH_SPAN_NAME, errorsEnvironmentsSearch(searchParams)),
  ]);
  const groups = rows.filter((row): row is JsErrorGroupRow => row.fingerprint != null);
  const summary = includeImpact
    ? toJsErrorSummary(rows.filter((row): row is JsErrorSummaryRow => row.fingerprint == null))
    : undefined;
  return {
    serviceName,
    errors: toJsErrors(groups),
    hasMoreErrors: toHasMoreErrors(groups),
    ...(summary && { summary }),
    histogramRange: {
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    },
    ...(searchParams.includeFilterOptions
      ? { filterOptions: toTabFilterOptions(ERROR_FILTER_NAMES, aggregations?.filterOptions) }
      : {}),
    environments: sortEnvironments(pickerEnvironments(aggregations)),
  };
};
