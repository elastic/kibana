/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';

export const registerStepDefinitions = (
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup
): void => {
  workflowsExtensions.registerStepDefinition(() =>
    import('./update_asset_criticality').then((m) => m.updateAssetCriticalityStepDefinition)
  );
  workflowsExtensions.registerStepDefinition(() =>
    import('./esql_query').then((m) => m.esqlQueryStepDefinition)
  );
  workflowsExtensions.registerStepDefinition(() =>
    import('./update_relationships').then((m) => m.updateRelationshipsStepDefinition)
  );
  workflowsExtensions.registerStepDefinition(() =>
    import('./clear_relationships').then((m) => m.clearRelationshipsStepDefinition)
  );
  workflowsExtensions.registerStepDefinition(() =>
    import('./report_maintainer_run').then((m) => m.reportMaintainerRunStepDefinition)
  );
};
