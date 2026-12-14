/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteOptions } from '.';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogsStatus } from '../lib/get_query_logs_status';

export const registerStatusRoute = ({ router, logger }: RouteOptions) => {
  router.get(
    {
      path: `${API_BASE_PATH}/status`,
      security: {
        authz: {
          requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE],
        },
      },
      validate: false,
      options: {
        access: 'internal',
      },
    },
    async (context, _request, response) => {
      try {
        const { elasticsearch } = await context.core;
        const status = await getQueryLogsStatus(elasticsearch.client.asCurrentUser);
        return response.ok({ body: status });
      } catch (error) {
        logger.error(`Failed to load query logs status: ${error}`);
        return response.customError({
          statusCode: 500,
          body: { message: 'Failed to load query logs status' },
        });
      }
    }
  );
};
