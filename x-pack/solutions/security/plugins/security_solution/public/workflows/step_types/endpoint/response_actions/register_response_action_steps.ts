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

  // One loader for all steps: each `import()` adds chunk-loading code to the page load bundle, and every
  // step is gated on the same product feature.
  workflowsExtensions.registerStepDefinitions(async () => {
    await deps.getStartServices();
    // The ESS and serverless plugins set the keys during setup, so they are known once start services resolve.
    // `null` (never set) fails closed: no step is offered.
    const keys = await firstValueFrom(deps.productFeatureKeys$);
    if (!keys?.has(ProductFeatureSecurityKey.endpointResponseActions)) {
      return [];
    }

    return import('./steps').then((m) => [
      m.isolateHostStepDefinition,
      m.releaseHostStepDefinition,
      m.killProcessStepDefinition,
      m.getRunningProcessesStepDefinition,
      m.getEndpointFileStepDefinition,
    ]);
  });
};
