/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import type { Observable } from 'rxjs';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { ExperimentalFeatures } from '../../../../../common/experimental_features';

const RESPONSE_ACTION_STEPS = [
  {
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    load: () => import('./isolate_host_step').then((m) => m.isolateHostStepDefinition),
  },
  {
    productFeature: ProductFeatureSecurityKey.endpointResponseActions,
    load: () => import('./release_host_step').then((m) => m.releaseHostStepDefinition),
  },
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

  for (const entry of RESPONSE_ACTION_STEPS) {
    workflowsExtensions.registerStepDefinition(async () => {
      await deps.getStartServices();
      // The ESS and serverless plugins set the keys during setup, so they are known once start services resolve.
      // `null` (never set) fails closed: the step is not offered.
      const keys = await firstValueFrom(deps.productFeatureKeys$);
      if (!keys?.has(entry.productFeature)) {
        return undefined;
      }

      return entry.load();
    });
  }
};
