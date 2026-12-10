/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { metrics, ValueType, type Attributes } from '@opentelemetry/api';

const meter = metrics.getMeter('kibana.esql');

const esqlRouteRequestCounter = meter.createCounter('kibana.esql.route.request.count', {
  description: 'Count of Kibana ES|QL route requests with outcome and status code',
  unit: '{request}',
  valueType: ValueType.INT,
});

export const getErrorStatusCode = (error: unknown): number => {
  const err = error as { statusCode?: number; meta?: { statusCode?: number } } | null;
  return err?.statusCode ?? err?.meta?.statusCode ?? 500;
};

/** Counts a request of `route` that succeeded. */
export const recordRouteSuccess = (route: string): void => {
  esqlRouteRequestCounter.add(1, {
    route,
    outcome: 'success',
    'http.response.status_code': 200,
  });
};

/** Counts a request of `route` that failed, with the status code the client got. */
export const recordRouteFailure = (
  route: string,
  statusCode: number,
  attributes?: Attributes
): void => {
  esqlRouteRequestCounter.add(1, {
    ...attributes,
    route,
    outcome: 'failure',
    'http.response.status_code': statusCode,
  });
};
