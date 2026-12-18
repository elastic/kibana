/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_FIELDS, EVENT_EXCEPTION } from '../../../../common/otel_data';
import { ERROR_FILTER_NAMES } from '../../../../common/tab_facets';
import { MAX_ENVIRONMENTS } from '../../../lib/constants';
import { environmentNotDefinedFilter } from '../../../lib/helpers/environment';
import { filterRuntimeMappings } from '../../../lib/otel/overview_filters';
import {
  applicationDocuments,
  environmentTerms,
  eventCount,
  otelSearchDefaults,
} from '../../../lib/otel/queries';
import { tabFilterOptionsAgg } from '../../../lib/otel/tab_filters';
import type { ApplicationSearchParams } from '../../application_tab_route';

/** The picker spans all environments; optional facet counts only include matching exceptions. */
export const errorsEnvironmentsSearch = ({
  includeFilterOptions,
  ...application
}: ApplicationSearchParams & { includeFilterOptions?: boolean }) => {
  return {
    ...otelSearchDefaults(application.indices.logs),
    ...(includeFilterOptions ? { runtime_mappings: filterRuntimeMappings() } : {}),
    query: {
      bool: {
        filter: applicationDocuments(application),
      },
    },
    aggs: {
      ...environmentTerms(MAX_ENVIRONMENTS),
      environmentNotDefined: { filter: environmentNotDefinedFilter(ENVIRONMENT_FIELDS) },
      ...(includeFilterOptions
        ? {
            filterOptions: tabFilterOptionsAgg(ERROR_FILTER_NAMES, application, [
              eventCount(EVENT_EXCEPTION).filter,
            ]),
          }
        : {}),
    },
  };
};
