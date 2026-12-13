/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AT_TIMESTAMP,
  ENVIRONMENT_NOT_DEFINED_VALUE,
  EXCEPTION_TYPE,
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  OTEL_EVENT_NAME,
  TELEMETRY_SDK_LANGUAGE,
  URL_FULL,
} from '@kbn/apm-types';
import { termQuery } from '@kbn/es-query';
import {
  BROWSER_SDK_LANGUAGE,
  BROWSER_TAG_NAME,
  CLICK_EVENTS,
  EVENT_EXCEPTION,
  OTEL_SPAN_NAME,
  PAGE_VIEW_EVENTS,
  URL_TEMPLATE,
  attributeField,
} from '../../../common/otel_data';
import { SOURCE_SESSION_ID_FIELD } from '../../../common/otel_source_fields';
import { toPagePath } from '../../../common/sessions';
import type { JsErrorBreadcrumb } from '../../../common/types/errors';
import { inEnvironmentFilter, otelSearchDefaults, serviceDocuments } from '../../lib/otel/queries';
import type { ApplicationSearch } from '../application_tab_route';
import { attributeString, fieldString, type OtelEventFields } from '../sessions/event_fields';
import { requestsQuery } from '../sessions/session_requests';

const eventNames = [...PAGE_VIEW_EVENTS, ...CLICK_EVENTS, EVENT_EXCEPTION];
const fields = [
  AT_TIMESTAMP,
  OTEL_EVENT_NAME,
  OTEL_SPAN_NAME,
  ...[
    URL_TEMPLATE,
    URL_FULL,
    BROWSER_TAG_NAME,
    EXCEPTION_TYPE,
    HTTP_REQUEST_METHOD,
    HTTP_RESPONSE_STATUS_CODE,
  ].map(attributeField),
];

const toBreadcrumb = (event: OtelEventFields): JsErrorBreadcrumb[] => {
  const timestamp = fieldString(event, AT_TIMESTAMP);
  if (!timestamp) {
    return [];
  }
  const name = fieldString(event, OTEL_EVENT_NAME) ?? fieldString(event, OTEL_SPAN_NAME);
  if (name === EVENT_EXCEPTION) {
    const type = attributeString(event, EXCEPTION_TYPE);
    return [
      { timestamp, kind: 'error', label: type && /^[\w.]{1,80}$/.test(type) ? type : 'Error' },
    ];
  }
  if (CLICK_EVENTS.some((click) => click === name)) {
    const tag = attributeString(event, BROWSER_TAG_NAME);
    return [
      { timestamp, kind: 'click', label: tag && /^[a-z]{1,24}$/i.test(tag) ? `<${tag}>` : 'Click' },
    ];
  }
  const path = toPagePath(attributeString(event, URL_TEMPLATE) ?? attributeString(event, URL_FULL));
  const page = path?.startsWith('/') && !path.startsWith('//') ? path.slice(0, 200) : null;
  if (PAGE_VIEW_EVENTS.some((view) => view === name)) {
    return [{ timestamp, kind: 'navigation', label: page ?? 'Navigation' }];
  }
  const method = attributeString(event, HTTP_REQUEST_METHOD);
  const status = attributeString(event, HTTP_RESPONSE_STATUS_CODE);
  const label = [
    method && /^[A-Z]{1,12}$/.test(method) ? method : 'HTTP',
    page,
    status && /^\d{3}$/.test(status) ? status : null,
  ]
    .filter(Boolean)
    .join(' ');
  return [{ timestamp, kind: 'request', label }];
};

export const getBreadcrumbs = async ({
  esClient,
  indices,
  serviceName,
  environment,
  start,
  timestamp,
  sessionId,
}: Pick<ApplicationSearch, 'esClient' | 'indices' | 'serviceName' | 'environment' | 'start'> & {
  timestamp: string;
  sessionId: string;
}): Promise<JsErrorBreadcrumb[]> => {
  const { hits } = await esClient.search('get_digital_experience_otel_error_breadcrumbs', {
    ...otelSearchDefaults(`${indices.telemetryLogs},${indices.traces}`),
    size: 8,
    _source: false,
    fields,
    sort: [{ [AT_TIMESTAMP]: 'desc' }],
    query: {
      bool: {
        filter: [
          {
            range: {
              [AT_TIMESTAMP]: {
                gte: new Date(start).toISOString(),
                lt: timestamp,
                format: 'strict_date_optional_time_nanos',
              },
            },
          },
          ...serviceDocuments(serviceName),
          ...termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE),
          ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
          inEnvironmentFilter(environment ?? ENVIRONMENT_NOT_DEFINED_VALUE),
        ],
        should: [
          { terms: { [OTEL_EVENT_NAME]: eventNames } },
          { terms: { [OTEL_SPAN_NAME]: eventNames } },
          requestsQuery(),
        ],
        minimum_should_match: 1,
      },
    },
  });
  return hits.hits.flatMap((hit) => toBreadcrumb(hit.fields ?? {})).reverse();
};
