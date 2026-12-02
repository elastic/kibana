/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, StartServicesAccessor } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE } from '@kbn/security-solution-features/constants';
import type { DeleteGapAutoFillSchedulerResponse } from '../../../../../../common/api/detection_engine/rule_gaps';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../../../common/constants';
import type { StartPlugins } from '../../../../../plugin_contract';
import type { SecuritySolutionPluginRouter } from '../../../../../types';
import { buildSiemResponse } from '../../../routes/utils';
import {
  GAP_AUTO_FILL_SCHEDULER_NOT_FOUND_MESSAGE,
  deleteGapAutoFillScheduler,
  ensureGapAutoFillSchedulerAccess,
  transformGapAutoFillScheduler,
} from '../../logic/gap_auto_fill_scheduler';
import { getTaskManager } from './get_task_manager';

export const deleteGapAutoFillSchedulerRoute = (
  router: SecuritySolutionPluginRouter,
  getStartServices: StartServicesAccessor<StartPlugins>
) => {
  router.versioned
    .delete({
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
        validate: false,
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<DeleteGapAutoFillSchedulerResponse>> => {
        const siemResponse = buildSiemResponse(response);

        try {
          const ctx = await context.resolve(['securitySolution', 'alerting', 'licensing']);
          ensureGapAutoFillSchedulerAccess({
            license: ctx.licensing.license,
            productFeaturesService: ctx.securitySolution.getProductFeatureService(),
          });

          const [rulesClient, taskManager] = await Promise.all([
            ctx.alerting.getRulesClient(),
            getTaskManager(getStartServices),
          ]);
          const scheduler = await deleteGapAutoFillScheduler({
            rulesClient,
            taskManager,
            spaceId: ctx.securitySolution.getSpaceId(),
          });

          if (!scheduler) {
            return siemResponse.error({
              statusCode: 404,
              body: GAP_AUTO_FILL_SCHEDULER_NOT_FOUND_MESSAGE,
            });
          }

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
