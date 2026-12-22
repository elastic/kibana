/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { RouteOptions } from '.';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogsSummary } from '../lib/get_query_logs_summary';
import { handleRequest } from './handle_request';

export const summaryQuerySchema = schema.object({
  range: schema.oneOf([schema.literal('1h'), schema.literal('24h'), schema.literal('7d')]),
  to: schema.number({
    min: 1,
    max: 8_640_000_000_000_000, // Maximum JavaScript Date in milliseconds.
    validate: (value) => (Number.isInteger(value) ? undefined : 'Expected integer milliseconds'),
  }),
  clusterUuid: schema.maybe(schema.boundedString({ minLength: 1, maxLength: 256 })),
  includeBackground: schema.boolean({ defaultValue: false }),
});

export const registerSummaryRoute = ({ router, logger }: RouteOptions): void => {
  router.get(
    {
      path: `${API_BASE_PATH}/summary`,
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
      validate: { query: summaryQuerySchema },
      options: { access: 'internal' },
    },
    (context, request, response) =>
      handleRequest({
        context,
        request,
        response,
        logger,
        errorMessage: 'Failed to load query logs summary',
        load: (client, signal) => getQueryLogsSummary(client, request.query, signal),
      })
  );
};
