/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';

/** Registers every AlertZero workflow step with one loader, which keeps the step schemas out of the page-load bundle. */
export const registerAlertZeroPublicStepDefinitions = (
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup
): void => {
  workflowsExtensions.registerStepDefinitions(() =>
    import('./step_definitions').then(({ alertZeroStepDefinitions }) => alertZeroStepDefinitions)
  );
};
