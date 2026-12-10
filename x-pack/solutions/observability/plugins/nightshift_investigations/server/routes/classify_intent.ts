/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_KEYWORD_LENGTH } from '../../common';
import { DECIDER_IDS } from '../lib/intent_router';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

export const MAX_CLASSIFY_TEXT_LENGTH = 4000;

export const classifyIntentRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/intent_router/_classify',
  options: {
    access: 'internal',
    summary: 'Classify a Slack mention',
    description:
      'Classifies a Slack mention as an ask or an investigation request with the intent ' +
      "router's deciders, and returns each decider's result. Used by the intent routing evals.",
  },
  security: {
    // Like starting an investigation: every call spends embedding and model inference, and
    // agentBuilder:write is the signal that a user may consume AI resources in this deployment.
    authz: {
      requiredPrivileges: ['agentBuilder:write'],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        text: z.string().min(1).max(MAX_CLASSIFY_TEXT_LENGTH),
        strategies: z.array(z.enum(DECIDER_IDS)).min(1).max(DECIDER_IDS.length).optional(),
        connector_id: z.string().min(1).max(MAX_KEYWORD_LENGTH).optional(),
      }),
    })
  ),
  handler: async ({ request, params, intentRouter }) => {
    const { text, strategies, connector_id: connectorId } = params.body;
    return intentRouter.classify({ request, text, strategies, connectorId });
  },
});
