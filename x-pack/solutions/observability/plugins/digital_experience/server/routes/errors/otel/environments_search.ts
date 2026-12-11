/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_FIELDS, OTEL_LOGS_INDEX } from '../../../../common/otel_data';
import { MAX_ENVIRONMENTS } from '../../../lib/constants';
import { environmentNotDefinedFilter } from '../../../lib/helpers/environment';
import {
  applicationDocuments,
  environmentTerms,
  otelSearchDefaults,
} from '../../../lib/otel/queries';
import type { ApplicationSearchParams } from '../../application_tab_route';

/**
 * The environments of one application's browser data, for the Errors tab's picker: up to
 * `MAX_ENVIRONMENTS` whatever the selected one, and whether some documents have none.
 */
export const errorsEnvironmentsSearch = (
  application: Pick<ApplicationSearchParams, 'serviceName' | 'start' | 'end' | 'kuery'>
) => {
  return {
    ...otelSearchDefaults(OTEL_LOGS_INDEX),
    query: {
      bool: {
        filter: applicationDocuments(application),
      },
    },
    aggs: {
      ...environmentTerms(MAX_ENVIRONMENTS),
      environmentNotDefined: { filter: environmentNotDefinedFilter(ENVIRONMENT_FIELDS) },
    },
  };
};
