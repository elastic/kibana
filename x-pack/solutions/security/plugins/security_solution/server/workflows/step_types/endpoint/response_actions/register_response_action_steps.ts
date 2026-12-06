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
import type { EndpointAppContextService } from '../../../../endpoint/endpoint_app_context_services';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { createIsolateHostStepDefinition } from './isolate_host/isolate_host_step';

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

  workflowsExtensions.registerStepDefinition(async () => {
    await getStartServices();

    try {
      if (!productFeaturesService.isEnabled(ProductFeatureSecurityKey.endpointResponseActions)) {
        logger.debug('Skipping response action workflow steps: product feature is disabled');
        return undefined;
      }
    } catch {
      logger.debug('Skipping response action workflow steps: product feature is unavailable');
      return undefined;
    }

    return createIsolateHostStepDefinition({ endpointAppContextService });
  });
};
