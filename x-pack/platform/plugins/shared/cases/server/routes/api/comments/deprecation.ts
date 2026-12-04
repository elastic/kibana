/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteDeprecationInfo } from '@kbn/core-http-server';

const CASES_API_DOCS_URL = 'https://www.elastic.co/docs/api/doc/kibana/group/endpoint-cases';

/**
 * Deprecation info for a `/comments` route, pointing to its `/attachments` replacement.
 */
export const getCommentsRouteDeprecation = (
  newApiMethod: 'GET' | 'POST' | 'PUT' | 'DELETE',
  newApiPath: string
): RouteDeprecationInfo => ({
  documentationUrl: CASES_API_DOCS_URL,
  severity: 'warning',
  reason: { type: 'migrate', newApiMethod, newApiPath },
});
