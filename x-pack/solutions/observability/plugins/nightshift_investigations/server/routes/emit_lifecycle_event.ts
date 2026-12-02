/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { EMITTED_INVESTIGATION_STATUSES } from '../../common/workflows/triggers';
import { MAX_KEYWORD_LENGTH } from '../../common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

export const emitLifecycleEventRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/lifecycle_events',
  options: {
    access: 'internal',
    summary: 'Emit an investigation lifecycle trigger event',
    description:
      'Accepts and ignores every status: the investigation agent emits running and completed from its own hooks. It stays so that an investigation run on an older workflow definition does not fail on the call.',
  },
  security: {
    authz: {
      requiredPrivileges: ['agentBuilder:write'],
    },
  },
  params: z.object({
    path: z.object({
      id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
    }),
    body: z.object({
      status: z.enum(EMITTED_INVESTIGATION_STATUSES),
    }),
  }),
  handler: async () => ({ accepted: false }),
});
