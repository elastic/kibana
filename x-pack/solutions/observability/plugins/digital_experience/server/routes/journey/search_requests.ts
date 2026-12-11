/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { termQuery } from '@kbn/es-query';
import {
  EVENT_NAVIGATION,
  OTEL_TELEMETRY_LOGS_INDEX,
} from '../../../common/otel_data';
import {
  JOURNEY_MAX_PAGES,
  JOURNEY_MAX_PAGE_VIEWS,
  JOURNEY_MAX_SESSIONS,
} from '../../../common/journey';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../common/otel_source_fields';
import { applicationDocuments, byEnvironment, otelSearchDefaults } from '../../lib/otel/queries';
import type { ApplicationSearchParams } from '../application_tab_route';

/**
 * The page views of the application: its pages by views, and each session's first page views in the
 * order they happened. The environments are those of the page views.
 */
export const journeySessionsSearch = ({ environment, ...application }: ApplicationSearchParams) => ({
  ...otelSearchDefaults(OTEL_TELEMETRY_LOGS_INDEX),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        ...termQuery(SOURCE_EVENT_NAME_FIELD, EVENT_NAVIGATION),
        { exists: { field: SOURCE_SESSION_ID_FIELD } },
        { exists: { field: SOURCE_URL_TEMPLATE_FIELD } },
      ],
    },
  },
  aggs: byEnvironment(environment, {
    pages: { terms: { field: SOURCE_URL_TEMPLATE_FIELD, size: JOURNEY_MAX_PAGES } },
    sessions: {
      terms: { field: SOURCE_SESSION_ID_FIELD, size: JOURNEY_MAX_SESSIONS },
      aggs: {
        path: {
          top_metrics: {
            metrics: [{ field: SOURCE_URL_TEMPLATE_FIELD }],
            sort: { '@timestamp': 'asc' as const },
            size: JOURNEY_MAX_PAGE_VIEWS,
          },
        },
      },
    },
  }),
});
