/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineRelationshipWorkflow } from './define_relationship_workflow';
import { PAGE_VALUE_PLACEHOLDERS } from './generator/build_relationship_workflow_yaml';
import {
  getAnyFieldNonEmptyFilter,
  LOOKBACK_30_DAYS,
  USER_TARGET_OF_ANY_DOCUMENT,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID =
  'system-entity-store-relationships-supervises-google-workspace';

const MANAGER_EMAIL = 'google_workspace.users.manager_email';

export const SUPERVISES_GOOGLE_WORKSPACE_CONFIG: RelationshipWorkflowConfig = {
  key: 'supervises_google_workspace',
  maintainerId: 'supervises',
  integrationId: 'google_workspace',
  label: 'supervises (Google Workspace)',
  description:
    'Finds the manager each user reports to in the Google Workspace directory and writes the users to their manager in the Entity Store as supervises relationships.',
  relationships: ['supervises'],
  source: {
    index: 'logs-google_workspace.users',
    actorFields: [MANAGER_EMAIL],
    comment:
      'A user that names a manager. The directory is read again on every sync and `@timestamp` is the time of the sync, so the lookback window holds the syncs that still run.',
    filters: [getAnyFieldNonEmptyFilter([MANAGER_EMAIL])],
  },
  window: LOOKBACK_30_DAYS,
  resetBeforeRun: true,
  validateTargetIds: true,
  targets: {
    comment:
      'A document names the manager of its own user, so the user of the document is the target and the manager is the actor. The directory holds one document per user per sync, so each user is first reduced to the manager of its newest document. The field can hold several managers, which are expanded after that, and a manager is keyed by email. The rows are limited to the values of this page: an expanded value can belong to another page. The step derives the id of the user as the Entity Store does and drops the documents without one; `filter_documents` is off because the engine reads every document that names a manager.',
    where: `${MANAGER_EMAIL} IS NOT NULL`,
    entityIds: [USER_TARGET_OF_ANY_DOCUMENT],
    commands: `| STATS managerKey = LAST(${MANAGER_EMAIL}, @timestamp) BY targetEntityId
| MV_EXPAND managerKey
| WHERE managerKey != ""
| EVAL actorUserId = CONCAT("user:", managerKey, "@google_workspace")
| WHERE COALESCE(actorUserId, "") != ""
    AND actorUserId != "user:@google_workspace"
    AND actorUserId RLIKE ".+:.+@.+"
| STATS supervises = VALUES(targetEntityId) BY actorUserId, managerKey
| WHERE managerKey IN (${PAGE_VALUE_PLACEHOLDERS})
| DROP managerKey`,
    pageValuesAsParams: true,
  },
};

/**
 * Finds the manager each user reports to in the Google Workspace directory and writes the users to
 * their manager in the Entity Store, after clearing the relationships of the previous run.
 * Installed once per space on demand, bound to the Entity Store maintainers service account: its
 * scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  SUPERVISES_GOOGLE_WORKSPACE_CONFIG
);
