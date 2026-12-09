/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  ServerStepDefinition,
  WorkflowsExtensionsServerPluginSetup,
} from '@kbn/workflows-extensions/server';
import {
  RESPONSE_ACTION_STEPS_PRODUCT_FEATURE,
  isResponseActionStepRegistrationAllowed,
} from '../../../../../common/workflows/step_types/endpoint/response_actions/factory/response_action_step_factory_common';
import type { ExperimentalFeatures } from '../../../../../common/experimental_features';
import type { EndpointAppContextService } from '../../../../endpoint/endpoint_app_context_services';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import type { ResponseActionStepFactoryDeps } from './factory/create_response_action_step';
import { createIsolateHostStepDefinition } from './isolate_host/isolate_host_step';

const RESPONSE_ACTION_SERVER_STEPS: ReadonlyArray<
  (deps: ResponseActionStepFactoryDeps) => ServerStepDefinition
> = [createIsolateHostStepDefinition];

export interface RegisterResponseActionWorkflowStepsDeps {
  experimentalFeatures: Pick<ExperimentalFeatures, 'responseActionsWorkflowStepsEnabled'>;
  endpointAppContextService: EndpointAppContextService;
  productFeaturesService: Pick<ProductFeaturesService, 'isEnabled'>;
  getStartServices: () => Promise<unknown>;
  logger: Logger;
}

export const registerResponseActionWorkflowSteps = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup,
  deps: RegisterResponseActionWorkflowStepsDeps
): void => {
  const {
    experimentalFeatures,
    endpointAppContextService,
    productFeaturesService,
    getStartServices,
    logger,
  } = deps;
  if (!experimentalFeatures.responseActionsWorkflowStepsEnabled) return;

  for (const createStepDefinition of RESPONSE_ACTION_SERVER_STEPS) {
    workflowsExtensions.registerStepDefinition(async () => {
      await getStartServices();

      let productFeatureEnabled: boolean | undefined;
      try {
        productFeatureEnabled = productFeaturesService.isEnabled(
          RESPONSE_ACTION_STEPS_PRODUCT_FEATURE
        );
      } catch {
        productFeatureEnabled = undefined;
      }
      if (!isResponseActionStepRegistrationAllowed({ productFeatureEnabled })) {
        logger.debug(
          productFeatureEnabled === undefined
            ? 'Skipping response action workflow steps: product feature is unavailable'
            : 'Skipping response action workflow steps: product feature is disabled'
        );
        return undefined;
      }

      return createStepDefinition({ endpointAppContextService });
    });
  }
};
