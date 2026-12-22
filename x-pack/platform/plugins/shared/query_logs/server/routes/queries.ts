/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getRecentQueries } from '../lib/get_recent_queries';
import { handleRequest } from './handle_request';
import type { RouteOptions } from '.';
import { summaryQuerySchema } from './summary';

export const queriesSchema = summaryQuerySchema.extends({
  problem: schema.maybe(
    schema.oneOf([
      schema.literal('any'),
      schema.literal('failed'),
      schema.literal('timedOut'),
      schema.literal('partial'),
    ])
  ),
  slowOnly: schema.maybe(schema.boolean()),
  queryType: schema.maybe(
    schema.oneOf([
      schema.literal('dsl'),
      schema.literal('esql'),
      schema.literal('sql'),
      schema.literal('eql'),
      schema.literal('promql'),
    ])
  ),
  sortField: schema.oneOf([schema.literal('timestamp'), schema.literal('duration')], {
    defaultValue: 'timestamp',
  }),
  sortDirection: schema.oneOf([schema.literal('asc'), schema.literal('desc')], {
    defaultValue: 'desc',
  }),
});

export const registerQueriesRoute = ({ router, logger }: RouteOptions): void => {
  router.get(
    {
      path: `${API_BASE_PATH}/queries`,
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
      validate: { query: queriesSchema },
      options: { access: 'internal' },
    },
    (context, request, response) =>
      handleRequest({
        context,
        request,
        response,
        logger,
        errorMessage: 'Failed to load recent queries',
        load: (client, signal) => getRecentQueries(client, request.query, signal),
      })
  );
};
