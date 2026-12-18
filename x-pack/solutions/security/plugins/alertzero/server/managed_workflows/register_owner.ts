/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTZERO_ENABLED_SETTING_ID, SYSTEM_SECURITY_WORKER_IDS } from '@kbn/alertzero-common';
import type { CoreStart } from '@kbn/core/server';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import { ALERTZERO_MANAGED_WORKFLOW_OWNER_ID } from '../../common/constants';

const workerDefinitionIds: ReadonlySet<string> = new Set(SYSTEM_SECURITY_WORKER_IDS);

export const registerOwner = ({
  getCoreStart,
  workflowsExtensions,
}: {
  getCoreStart: () => Promise<CoreStart>;
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
}): void => {
  workflowsExtensions.registerManagedWorkflowOwner(ALERTZERO_MANAGED_WORKFLOW_OWNER_ID, {
    canStartExecution: async ({ definitionId, spaceId }) => {
      // Check Worker entry points so child workflows of runs already started can finish.
      if (!workerDefinitionIds.has(definitionId)) {
        return true;
      }

      const { savedObjects, uiSettings } = await getCoreStart();
      const settings = uiSettings.asScopedToClient(
        savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId)
      );
      // A settings write only invalidates the cache on the Kibana instance that handled it.
      const values = await settings.getUserProvided<boolean>(true);
      const { userValue } = values[ALERTZERO_ENABLED_SETTING_ID] ?? {};
      return (userValue ?? settings.getRegistered()[ALERTZERO_ENABLED_SETTING_ID]?.value) === true;
    },
  });
};
