/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type { ExperimentalFeatures } from '../../../../../common/experimental_features';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { IsolateHostStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import { ReleaseHostStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import { KillProcessStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/kill_process/kill_process_step_common';
import { createKillProcessStepDefinition } from './kill_process/kill_process_step';
import { createReleaseHostStepDefinition } from './release_host/release_host_step';
import { createIsolateHostStepDefinition } from './isolate_host/isolate_host_step';

import { GetRunningProcessesStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import { createGetRunningProcessesStepDefinition } from './get_running_processes/get_running_processes_step';
import { GetEndpointFileStepId } from '../../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import { createGetEndpointFileStepDefinition } from './get_file/get_file_step';

const RESPONSE_ACTION_STEPS = [
  {
    id: IsolateHostStepId,
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    create: createIsolateHostStepDefinition,
  },
  {
    id: ReleaseHostStepId,
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    create: createReleaseHostStepDefinition,
  },
  {
    id: KillProcessStepId,
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    create: createKillProcessStepDefinition,
  },
  {
    id: GetRunningProcessesStepId,
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    create: createGetRunningProcessesStepDefinition,
  },
  {
    id: GetEndpointFileStepId,
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    create: createGetEndpointFileStepDefinition,
  },
] as const;

export interface RegisterResponseActionWorkflowStepsDeps {
  experimentalFeatures: Pick<ExperimentalFeatures, 'responseActionsWorkflowStepsEnabled'>;
  productFeaturesService: Pick<ProductFeaturesService, 'isEnabled'>;
  getStartServices: () => Promise<unknown>;
  logger: Logger;
}

export const registerResponseActionWorkflowSteps = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup,
  deps: RegisterResponseActionWorkflowStepsDeps
): void => {
  const { experimentalFeatures, productFeaturesService, getStartServices, logger } = deps;
  if (!experimentalFeatures.responseActionsWorkflowStepsEnabled) return;

  for (const { id, productFeature, create } of RESPONSE_ACTION_STEPS) {
    workflowsExtensions.registerStepDefinition(async () => {
      await getStartServices();

      try {
        if (!productFeaturesService.isEnabled(productFeature)) {
          logger.debug(`Skipping ${id}: product feature is disabled`);
          return undefined;
        }
      } catch {
        logger.debug(`Skipping ${id}: product feature is unavailable`);
        return undefined;
      }

      return create();
    });
  }
};
