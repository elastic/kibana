/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_KEYWORD_LENGTH } from '../../common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { rethrowInvestigationClientError } from './rethrow_investigation_client_error';

export const retryInvestigationRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/_retry',
  options: {
    access: 'internal',
    summary: 'Retry the latest run of an investigation',
    description:
      'Runs the latest run of an open investigation again, as a follow-up round on the same ' +
      'investigation, with the same request, subjects and context. Refused with a conflict when ' +
      'the investigation is closed or its latest run did not fail, time out or get cancelled.',
  },
  security: {
    authz: {
      requiredPrivileges: ['agentBuilder:write'],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
      }),
    })
  ),
  handler: async ({ request, params, getInvestigationsClient }) => {
    try {
      return await getInvestigationsClient(request).retry(params.path.id);
    } catch (error) {
      rethrowInvestigationClientError(error);
    }
  },
});
