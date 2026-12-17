/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_FILTER_NAMES } from '../../../common/journeys';
import { ENVIRONMENT_FIELDS, EVENT_NAVIGATION } from '../../../common/otel_data';
import { MAX_ENVIRONMENTS } from '../../lib/constants';
import { environmentNotDefinedFilter } from '../../lib/helpers/environment';
import { filterRuntimeMappings } from '../../lib/otel/overview_filters';
import {
  applicationDocuments,
  environmentTerms,
  eventCount,
  otelSearchDefaults,
} from '../../lib/otel/queries';
import { tabFilterOptionsAgg } from '../../lib/otel/tab_filters';
import type { ApplicationSearchParams } from '../application_tab_route';

/**
 * The application's environments, and each journey filter's most used values among its page views
 * narrowed by the other selected filters, for the Journeys tab's pickers. The KQL query narrows the
 * journey, not the pickers.
 */
export const journeyPickerSearch = (application: ApplicationSearchParams) => ({
  ...otelSearchDefaults(application.indices.logs),
  runtime_mappings: filterRuntimeMappings(),
  query: { bool: { filter: applicationDocuments({ ...application, kuery: undefined }) } },
  aggs: {
    ...environmentTerms(MAX_ENVIRONMENTS),
    environmentNotDefined: { filter: environmentNotDefinedFilter(ENVIRONMENT_FIELDS) },
    filterOptions: tabFilterOptionsAgg(JOURNEY_FILTER_NAMES, application, [
      eventCount(EVENT_NAVIGATION).filter,
    ]),
  },
});
