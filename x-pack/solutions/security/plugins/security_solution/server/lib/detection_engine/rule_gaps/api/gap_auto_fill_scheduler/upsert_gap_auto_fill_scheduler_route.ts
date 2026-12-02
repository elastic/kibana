/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, StartServicesAccessor } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE } from '@kbn/security-solution-features/constants';
import type { UpsertGapAutoFillSchedulerResponse } from '../../../../../../common/api/detection_engine/rule_gaps';
import { UpsertGapAutoFillSchedulerRequestBody } from '../../../../../../common/api/detection_engine/rule_gaps';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../../../common/constants';
import type { StartPlugins } from '../../../../../plugin_contract';
import type { SecuritySolutionPluginRouter } from '../../../../../types';
import { buildSiemResponse } from '../../../routes/utils';
import {
  ensureGapAutoFillSchedulerAccess,
  transformGapAutoFillScheduler,
  upsertGapAutoFillScheduler,
} from '../../logic/gap_auto_fill_scheduler';
import { getTaskManager, getUnsecuredBackfillSavedObjectsClient } from './start_services';

export const upsertGapAutoFillSchedulerRoute = (
  router: SecuritySolutionPluginRouter,
  getStartServices: StartServicesAccessor<StartPlugins>
) => {
  router.versioned
    .put({
      access: 'public',
      path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
      security: {
        authz: {
          requiredPrivileges: [RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE],
        },
      },
    })
    .addVersion(
      {
        version: '2023-10-31',
        validate: {
          request: {
            body: buildRouteValidationWithZod(UpsertGapAutoFillSchedulerRequestBody),
          },
        },
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<UpsertGapAutoFillSchedulerResponse>> => {
        const siemResponse = buildSiemResponse(response);

        try {
          const ctx = await context.resolve(['securitySolution', 'alerting', 'licensing']);
          ensureGapAutoFillSchedulerAccess({
            license: ctx.licensing.license,
            productFeaturesService: ctx.securitySolution.getProductFeatureService(),
          });

          const [rulesClient, taskManager, backfillSavedObjectsClient] = await Promise.all([
            ctx.alerting.getRulesClient(),
            getTaskManager(getStartServices),
            getUnsecuredBackfillSavedObjectsClient(getStartServices, request),
          ]);
          const scheduler = await upsertGapAutoFillScheduler({
            rulesClient,
            taskManager,
            backfillSavedObjectsClient,
            spaceId: ctx.securitySolution.getSpaceId(),
            request,
            body: request.body,
          });

          return response.ok({ body: transformGapAutoFillScheduler(scheduler) });
        } catch (err) {
          const error = transformError(err);
          return siemResponse.error({
            body: error.message,
            statusCode: error.statusCode,
          });
        }
      }
    );
};
