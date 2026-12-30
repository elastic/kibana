/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsServiceSetup } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import {
  backgroundTaskNodeMapping,
  taskMappings,
  apiKeyToInvalidateMappings,
  taskExecutionControlMapping,
  executionCredentialMapping,
} from './mappings';
import { getMigrations } from './migrations';
import { getOldestIdleActionTask } from '../queries/oldest_idle_action_task';
import { TASK_MANAGER_INDEX } from '../constants';
import {
  backgroundTaskNodeModelVersions,
  taskModelVersions,
  apiKeyToInvalidateModelVersions,
  taskExecutionControlModelVersions,
  executionCredentialModelVersions,
} from './model_versions';

export {
  scheduleRruleSchemaV1,
  scheduleRruleSchemaV2,
  scheduleRruleSchemaV3,
} from './schemas/rrule';

export const TASK_SO_NAME = 'task';
export const BACKGROUND_TASK_NODE_SO_NAME = 'background-task-node';
export const INVALIDATE_API_KEY_SO_NAME = 'api_key_to_invalidate';
export const TASK_EXECUTION_CONTROL_SO_NAME = 'task-execution-control';
export const EXECUTION_CREDENTIAL_SO_NAME = 'execution-credential';

export function setupSavedObjects(savedObjects: SavedObjectsServiceSetup) {
  savedObjects.registerType({
    name: TASK_SO_NAME,
    namespaceType: 'agnostic',
    hidden: true,
    convertToAliasScript: `ctx._id = ctx._source.type + ':' + ctx._id; ctx._source.remove("kibana")`,
    mappings: taskMappings,
    migrations: getMigrations(),
    indexPattern: TASK_MANAGER_INDEX,
    excludeOnUpgrade: async ({ readonlyEsClient }) => {
      const oldestNeededActionParams = await getOldestIdleActionTask(
        readonlyEsClient,
        TASK_MANAGER_INDEX
      );

      // Delete all action tasks that have failed and are no longer needed
      return {
        bool: {
          must: [
            {
              terms: {
                'task.taskType': [
                  'actions:.email',
                  'actions:.index',
                  'actions:.pagerduty',
                  'actions:.swimlane',
                  'actions:.server-log',
                  'actions:.slack',
                  'actions:.webhook',
                  'actions:.servicenow',
                  'actions:.servicenow-sir',
                  'actions:.jira',
                  'actions:.resilient',
                  'actions:.teams',
                  'actions:.sentinelone',
                ],
              },
            },
            {
              term: { type: 'task' },
            },
            {
              term: { 'task.status': 'failed' },
            },
            {
              range: {
                'task.runAt': {
                  // Only apply to tasks that were run before the oldest needed action
                  lt: oldestNeededActionParams,
                },
              },
            },
          ],
        },
      } as estypes.QueryDslQueryContainer;
    },
    modelVersions: taskModelVersions,
  });

  savedObjects.registerType({
    name: BACKGROUND_TASK_NODE_SO_NAME,
    namespaceType: 'agnostic',
    hidden: true,
    mappings: backgroundTaskNodeMapping,
    indexPattern: TASK_MANAGER_INDEX,
    modelVersions: backgroundTaskNodeModelVersions,
  });

  savedObjects.registerType({
    name: INVALIDATE_API_KEY_SO_NAME,
    namespaceType: 'agnostic',
    hidden: true,
    mappings: apiKeyToInvalidateMappings,
    indexPattern: TASK_MANAGER_INDEX,
    modelVersions: apiKeyToInvalidateModelVersions,
  });

  savedObjects.registerType({
    name: TASK_EXECUTION_CONTROL_SO_NAME,
    namespaceType: 'agnostic',
    hidden: true,
    mappings: taskExecutionControlMapping,
    indexPattern: TASK_MANAGER_INDEX,
    modelVersions: taskExecutionControlModelVersions,
  });

  // Interim Task Manager ownership until the shared Response Ops execution credentials
  // package lands (https://github.com/elastic/kibana/issues/312882).
  // Intentionally omits `indexPattern` so credentials live in the default `.kibana`
  // Saved Objects index rather than `.kibana_task_manager` — moving the type registration
  // later requires no document data migration, though the `execution-credential` in-use
  // checks in `invalidate_api_keys_task` and any pending `api_key_to_invalidate` markers
  // live in Task Manager and must transition with the type.
  savedObjects.registerType({
    name: EXECUTION_CREDENTIAL_SO_NAME,
    namespaceType: 'agnostic',
    hidden: true,
    mappings: executionCredentialMapping,
    management: { importableAndExportable: false },
    modelVersions: executionCredentialModelVersions,
  });
}
