/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogSources } from '../lib/get_query_log_sources';
import { handleRequest } from './handle_request';
import { summaryQuerySchema } from './summary';
import type { RouteOptions } from '.';

export const registerSourcesRoute = ({ router, logger }: RouteOptions): void => {
  router.get(
    {
      path: `${API_BASE_PATH}/sources`,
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
        errorMessage: 'Failed to load query log sources',
        load: (client, signal) => getQueryLogSources(client, request.query, signal),
      })
  );
};
