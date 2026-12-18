/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';

/** Registers the Nightshift investigations workflow steps with one dynamic import. */
export const registerInvestigationsWorkflowSteps = (
  workflowsExtensions:
    | Pick<WorkflowsExtensionsPublicPluginSetup, 'registerStepDefinitions'>
    | undefined
): void => {
  if (!workflowsExtensions) {
    return;
  }

  workflowsExtensions.registerStepDefinitions(() =>
    import('./definitions').then(
      ({ investigationsStepDefinitions }) => investigationsStepDefinitions
    )
  );
};
