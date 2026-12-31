/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogDetails } from '../lib/get_query_log_details';
import { decodeQueryLogId } from '../lib/query_log_id';
import type { RouteOptions } from '.';
import { handleRequest } from './handle_request';

export const queryDetailsParams = schema.object({
  id: schema.boundedString({
    minLength: 1,
    // Upper bound for the encoded token. decodeQueryLogId enforces the exact limits:
    // 255 bytes for the backing index and 512 bytes for the document ID.
    maxLength: 4608,
    validate: (value) => (/^[A-Za-z0-9_-]+$/.test(value) ? undefined : 'Invalid query log ID'),
  }),
});

export const registerQueryDetailsRoute = ({ router, logger }: RouteOptions): void => {
  router.get(
    {
      path: `${API_BASE_PATH}/queries/{id}`,
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
      validate: { params: queryDetailsParams },
      options: { access: 'internal' },
    },
    async (context, request, response) => {
      const key = decodeQueryLogId(request.params.id);
      if (!key) return response.badRequest({ body: 'Invalid query log ID' });
      return handleRequest({
        context,
        request,
        response,
        logger,
        errorMessage: 'Failed to load query log details',
        load: (client, signal) => getQueryLogDetails(client, key, signal),
      });
    }
  );
};
