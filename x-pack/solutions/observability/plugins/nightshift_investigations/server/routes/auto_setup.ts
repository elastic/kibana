/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { lazySchema, z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import {
  MAX_AUTO_SETUP_EXISTING_LENGTH,
  type GetAutoSetupResponse,
  type StartAutoSetupResponse,
} from '../../common/auto_setup';
import { OnboardingUnavailableError } from '../onboarding/errors';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

const rethrowUnavailable = (error: unknown): never => {
  if (error instanceof OnboardingUnavailableError) {
    throw serverUnavailable(error.message);
  }
  throw error;
};

const getAutoSetupRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/auto_setup',
  options: {
    access: 'internal',
    summary: 'Get the latest auto-setup suggestions',
    description: "Returns the space's latest auto-setup workflow execution and its suggestions.",
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({ query: z.object({ executionId: z.string().max(128).optional() }).optional() })
  ),
  handler: async ({ request, params, autoSetupClient }): Promise<GetAutoSetupResponse> => {
    try {
      return await autoSetupClient.get(request, params?.query?.executionId);
    } catch (error) {
      return rethrowUnavailable(error);
    }
  },
});

const startAutoSetupRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/auto_setup',
  options: {
    access: 'internal',
    summary: 'Start the auto-setup analysis',
    description:
      'Starts the auto-setup workflow: the investigation agent analyzes the cluster read-only and suggests automations, alert rules and investigation limits.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] } },
  params: lazySchema(() =>
    z.object({
      body: z.object({ existing: z.string().max(MAX_AUTO_SETUP_EXISTING_LENGTH) }),
    })
  ),
  handler: async ({ request, params, autoSetupClient }): Promise<StartAutoSetupResponse> => {
    try {
      return await autoSetupClient.start(request, params.body.existing);
    } catch (error) {
      return rethrowUnavailable(error);
    }
  },
});

export const autoSetupRoutes = {
  ...getAutoSetupRoute,
  ...startAutoSetupRoute,
};
