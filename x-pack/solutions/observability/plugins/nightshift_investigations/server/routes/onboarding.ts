/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import {
  NIGHTSHIFT_API_PRIVILEGES,
  NIGHTSHIFT_MANAGE_AND_CONFIGURE_API_PRIVILEGES,
} from '@kbn/nightshift-shared';
import type {
  EnableOnboardingResponse,
  GetOnboardingResponse,
  StartOnboardingSuggestionsResponse,
} from '../../common/onboarding';
import { OnboardingUnavailableError } from '../onboarding/onboarding_client';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

const rethrowOnboardingError = (error: unknown): never => {
  if (error instanceof OnboardingUnavailableError) {
    throw serverUnavailable(error.message);
  }
  throw error;
};

const getOnboardingRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/onboarding',
  options: {
    access: 'internal',
    summary: 'Get onboarding state',
    description:
      "Returns the space's latest onboarding suggestions workflow execution and the first investigations it suggested.",
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read],
      // The agent's live progress is read as the internal user, so only managers get it.
      extendedPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: z.object({}),
  handler: async ({ request, onboardingClient }): Promise<GetOnboardingResponse> => {
    try {
      return await onboardingClient.get(request, {
        includeProgress: request.authzResult?.[NIGHTSHIFT_API_PRIVILEGES.manage] === true,
      });
    } catch (error) {
      return rethrowOnboardingError(error);
    }
  },
});

const enableOnboardingRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/onboarding/enable',
  options: {
    access: 'internal',
    summary: 'Enable nightshift in the space',
    description:
      'The first onboarding step: installs the investigation agent in the current space, so it ' +
      'can be configured in Agent Builder and run investigations there. Idempotent.',
  },
  security: { authz: { requiredPrivileges: NIGHTSHIFT_MANAGE_AND_CONFIGURE_API_PRIVILEGES } },
  params: z.object({}),
  handler: async ({ request, onboardingClient }): Promise<EnableOnboardingResponse> => {
    try {
      return await onboardingClient.enable(request);
    } catch (error) {
      return rethrowOnboardingError(error);
    }
  },
});

const startOnboardingSuggestionsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/onboarding/suggestions',
  options: {
    access: 'internal',
    summary: 'Suggest first investigations',
    description:
      'Starts the onboarding suggestions workflow: the investigation agent explores the space from its sandbox and suggests first investigations.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] } },
  params: z.object({}),
  handler: async ({ request, onboardingClient }): Promise<StartOnboardingSuggestionsResponse> => {
    try {
      return await onboardingClient.start(request);
    } catch (error) {
      return rethrowOnboardingError(error);
    }
  },
});

export const onboardingRoutes = {
  ...getOnboardingRoute,
  ...enableOnboardingRoute,
  ...startOnboardingSuggestionsRoute,
};
