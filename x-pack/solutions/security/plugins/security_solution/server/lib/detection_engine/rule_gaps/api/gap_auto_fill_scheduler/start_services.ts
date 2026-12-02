/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  KibanaRequest,
  SavedObjectsClientContract,
  StartServicesAccessor,
} from '@kbn/core/server';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { AD_HOC_RUN_SAVED_OBJECT_TYPE } from '@kbn/alerting-plugin/server/saved_objects';
import type { StartPlugins } from '../../../../../plugin_contract';

/**
 * The scheduler routes read the scheduler task directly to verify which space owns it and
 * whether it matches the stored scheduler. Task manager is an optional plugin dependency,
 * but the gap auto fill scheduler cannot function without it.
 */
export const getTaskManager = async (
  getStartServices: StartServicesAccessor<StartPlugins>
): Promise<TaskManagerStartContract> => {
  const [, { taskManager }] = await getStartServices();
  if (!taskManager) {
    throw new Error('Task manager plugin is not available');
  }
  return taskManager;
};

/**
 * A saved objects client scoped to the request's space that can see the alerting backfill
 * (`ad_hoc_run_params`) saved objects without per-rule-type authorization filtering. It mirrors
 * the client alerting uses to clean up a scheduler's backfills, so a count taken with it
 * reflects exactly what that cleanup would still find.
 */
export const getUnsecuredBackfillSavedObjectsClient = async (
  getStartServices: StartServicesAccessor<StartPlugins>,
  request: KibanaRequest
): Promise<SavedObjectsClientContract> => {
  const [core] = await getStartServices();
  return core.savedObjects.getScopedClient(request, {
    excludedExtensions: [SECURITY_EXTENSION_ID],
    includedHiddenTypes: [AD_HOC_RUN_SAVED_OBJECT_TYPE],
  });
};
