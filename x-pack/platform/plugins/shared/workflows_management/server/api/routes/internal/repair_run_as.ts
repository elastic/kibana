/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteDependencies } from '../types';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import { WORKFLOW_UPDATE_SECURITY } from '../utils/route_security';
import { idParamSchema } from '../utils/schemas';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const registerRepairRunAsRoute = ({ router, api }: RouteDependencies): void => {
  router.versioned
    .post({
      path: '/internal/workflows/{id}/_repair_run_as',
      access: 'internal',
      security: WORKFLOW_UPDATE_SECURITY,
      summary: 'Repair the current workflow owner credential',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { params: idParamSchema } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          await api.repairRunAs(request.params.id, request.spaceId, request);
          return response.noContent();
        } catch (error) {
          return handleRouteError(response, error);
        }
      })
    );
};
