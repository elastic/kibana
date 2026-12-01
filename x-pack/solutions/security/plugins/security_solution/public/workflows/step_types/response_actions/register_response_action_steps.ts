/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import type { Observable } from 'rxjs';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { ExperimentalFeatures } from '../../../../common/experimental_features';
import {
  RESPONSE_ACTION_STEPS_PRODUCT_FEATURE,
  isResponseActionStepRegistrationAllowed,
} from '../../../../common/workflows/step_types/response_actions/factory/response_action_step_factory_common';

const RESPONSE_ACTION_PUBLIC_STEP_LOADERS = [
  () => import('./isolate_host_step').then((m) => m.isolateHostStepDefinition),
] as const;

export interface RegisterResponseActionWorkflowStepsDeps {
  experimentalFeatures: Pick<ExperimentalFeatures, 'responseActionsWorkflowStepsEnabled'>;
  productFeatureKeys$: Observable<Set<ProductFeatureKeyType> | null>;
  getStartServices: () => Promise<unknown>;
}

export const registerResponseActionWorkflowSteps = (
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup,
  deps: RegisterResponseActionWorkflowStepsDeps
): void => {
  if (!deps.experimentalFeatures.responseActionsWorkflowStepsEnabled) {
    return;
  }

  for (const loadStepDefinition of RESPONSE_ACTION_PUBLIC_STEP_LOADERS) {
    workflowsExtensions.registerStepDefinition(async () => {
      await deps.getStartServices();
      // The ESS and serverless plugins set the keys during setup, so they are known once start services resolve.
      // `null` (never set) fails closed: the step is not offered.
      const keys = await firstValueFrom(deps.productFeatureKeys$);
      if (
        !isResponseActionStepRegistrationAllowed({
          flagEnabled: true,
          productFeatureEnabled:
            keys === null ? undefined : keys.has(RESPONSE_ACTION_STEPS_PRODUCT_FEATURE),
        })
      ) {
        return undefined;
      }

      return loadStepDefinition();
    });
  }
};
