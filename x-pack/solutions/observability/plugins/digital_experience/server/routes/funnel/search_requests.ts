/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { termQuery } from '@kbn/es-query';
import { HTTP_REQUEST_METHOD, HTTP_RESPONSE_STATUS_CODE } from '@kbn/apm-types';
import {
  EVENT_NAVIGATION,
  EVENT_USER_ACTION_CLICK,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
  attributeField,
} from '../../../common/otel_data';
import {
  FUNNEL_MAX_PAGES,
  FUNNEL_MAX_SESSIONS,
  parseRequestStep,
  type FunnelStepDef,
} from '../../../common/funnel';
import {
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../common/otel_source_fields';
import {
  applicationDocuments,
  byEnvironment,
  httpRequestDocuments,
  inEnvironmentFilter,
  otelSearchDefaults,
} from '../../lib/otel/queries';
import type { ApplicationSearchParams } from '../application_tab_route';

const URL_FULL_FIELD = attributeField('url.full');

/** The logs and the spans: a step is a page view or click (logs) or a request (spans). */
const FUNNEL_INDEX = `${OTEL_TELEMETRY_LOGS_INDEX},${OTEL_TRACES_INDEX}`;

const escapeWildcard = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

/** The documents that complete a step. */
export const stepFilter = (step: FunnelStepDef): estypes.QueryDslQueryContainer => {
  switch (step.type) {
    case 'page':
      return {
        bool: {
          filter: [
            ...termQuery(SOURCE_EVENT_NAME_FIELD, EVENT_NAVIGATION),
            ...termQuery(SOURCE_URL_TEMPLATE_FIELD, step.value),
          ],
        },
      };
    case 'click':
      return {
        bool: {
          filter: [
            ...termQuery(SOURCE_EVENT_NAME_FIELD, EVENT_USER_ACTION_CLICK),
            ...termQuery(SOURCE_CSS_SELECTOR_FIELD, step.value),
          ],
        },
      };
    case 'outcome': {
      const { method, path } = parseRequestStep(step.value);
      const pattern = escapeWildcard(path);
      return {
        bool: {
          filter: [
            ...httpRequestDocuments(),
            ...(method ? termQuery(HTTP_REQUEST_METHOD, method) : []),
            { range: { [HTTP_RESPONSE_STATUS_CODE]: { gte: 200, lt: 400 } } },
            {
              // The path ends the URL or is followed by a query string.
              bool: {
                should: [
                  { wildcard: { [URL_FULL_FIELD]: { value: `*${pattern}` } } },
                  { wildcard: { [URL_FULL_FIELD]: { value: `*${pattern}\\?*` } } },
                ],
                minimum_should_match: 1,
              },
            },
          ],
        },
      };
    }
  }
};

/** The application's environments and the pages viewed, most viewed first. */
export const funnelPagesSearch = ({
  environment,
  ...application
}: ApplicationSearchParams) => ({
  ...otelSearchDefaults(FUNNEL_INDEX),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        ...termQuery(SOURCE_EVENT_NAME_FIELD, EVENT_NAVIGATION),
      ],
    },
  },
  aggs: byEnvironment(environment, {
    pages: { terms: { field: SOURCE_URL_TEMPLATE_FIELD, size: FUNNEL_MAX_PAGES } },
  }),
});

/**
 * The sessions of the application, each with the first time it did what each step asks, in the
 * order of the steps. A session that never did a step has no time for it.
 */
export const funnelSessionsSearch = ({
  environment,
  steps,
  ...application
}: ApplicationSearchParams & { steps: FunnelStepDef[] }) => ({
  ...otelSearchDefaults(FUNNEL_INDEX),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        inEnvironmentFilter(environment),
        { exists: { field: SOURCE_SESSION_ID_FIELD } },
      ],
    },
  },
  aggs: {
    sessions: {
      terms: { field: SOURCE_SESSION_ID_FIELD, size: FUNNEL_MAX_SESSIONS },
      aggs: {
        steps: {
          filters: { filters: steps.map(stepFilter) },
          aggs: { first: { min: { field: '@timestamp' } } },
        },
      },
    },
    sessionCount: { cardinality: { field: SOURCE_SESSION_ID_FIELD } },
  },
});
