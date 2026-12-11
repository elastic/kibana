/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationErrorsResponse } from '../../../../common/types/errors';
import { runEsql } from '../../../lib/esql';
import { sortEnvironments, withNotDefined } from '../../../lib/helpers/environment';
import { environmentsOf } from '../../../lib/otel/environments';
import type { ApplicationSearch } from '../../application_tab_route';
import { ERRORS_ENVIRONMENTS_SEARCH_SPAN_NAME, ERRORS_SEARCH_SPAN_NAME } from '../constants';
import { errorsEnvironmentsSearch } from './environments_search';
import { errorsGroupsFilter, jsErrorGroupsQuery, type JsErrorGroupRow } from './errors_query';
import { toHasMoreErrors, toJsErrors } from './to_js_errors';

/** The JS errors of one EDOT Browser application, for its Errors tab. */
export const getOtelErrors = async ({
  esClient,
  ...searchParams
}: ApplicationSearch): Promise<ApplicationErrorsResponse> => {
  const { filters = {}, serviceName } = searchParams;
  const [rows, { aggregations }] = await Promise.all([
    runEsql<JsErrorGroupRow>(
      esClient,
      ERRORS_SEARCH_SPAN_NAME,
      jsErrorGroupsQuery(filters, searchParams),
      errorsGroupsFilter(searchParams)
    ),
    esClient.search(ERRORS_ENVIRONMENTS_SEARCH_SPAN_NAME, errorsEnvironmentsSearch(searchParams)),
  ]);
  return {
    serviceName,
    errors: toJsErrors(rows),
    hasMoreErrors: toHasMoreErrors(rows),
    histogramRange: {
      start: new Date(searchParams.start).toISOString(),
      end: new Date(searchParams.end).toISOString(),
    },
    environments: sortEnvironments(
      withNotDefined(
        environmentsOf(aggregations),
        aggregations?.environmentNotDefined.doc_count ?? 0
      )
    ),
  };
};
