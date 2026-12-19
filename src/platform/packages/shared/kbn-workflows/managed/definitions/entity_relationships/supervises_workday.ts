/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineRelationshipWorkflow } from './define_relationship_workflow';
import { PAGE_SIZE, PAGE_VALUE_PLACEHOLDERS } from './generator/build_relationship_workflow_yaml';
import { getAnyFieldNonEmptyFilter, USER_TARGET_OF_ANY_DOCUMENT } from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID =
  'system-entity-store-relationships-supervises-workday';

const MANAGER_EMAIL = 'workday.user.Manager_Email';
const MANAGER_ID = 'workday.user.Manager_ID';

export const SUPERVISES_WORKDAY_CONFIG: RelationshipWorkflowConfig = {
  key: 'supervises_workday',
  maintainerId: 'supervises',
  integrationId: 'workday',
  label: 'supervises (Workday)',
  description:
    'Finds the manager each worker reports to in the Workday user inventory and writes the workers to their manager in the Entity Store as supervises relationships.',
  relationships: ['supervises'],
  source: {
    index: 'logs-workday.user',
    actorFields: [MANAGER_EMAIL, MANAGER_ID],
    comment:
      'A worker that names a manager. `@timestamp` is the day the worker was hired, so later runs are narrowed by `event.ingested` instead.',
    filters: [getAnyFieldNonEmptyFilter([MANAGER_EMAIL, MANAGER_ID])],
  },
  window: { type: 'ingested', days: 30 },
  resetBeforeRun: true,
  validateTargetIds: true,
  targets: {
    comment:
      'A document names the manager of its own user, so the user of the document is the target and the manager is the actor. The inventory holds one document per worker per sync, so each worker is first reduced to the manager of its newest document. A manager is then keyed by email and by id, whichever the worker names, and the rows are limited to the values of this page: the filter also matches workers through the other field, whose value can belong to another page. The step derives the id of the worker as the Entity Store does and drops the documents without one; `filter_documents` is off because the engine reads every document that names a manager.',
    where: `(${MANAGER_EMAIL} IS NOT NULL OR ${MANAGER_ID} IS NOT NULL)`,
    entityIds: [USER_TARGET_OF_ANY_DOCUMENT],
    commands: `| EVAL managerKey = CASE(${MANAGER_EMAIL} IS NULL, ${MANAGER_ID}, ${MANAGER_ID} IS NULL, ${MANAGER_EMAIL}, MV_APPEND(${MANAGER_EMAIL}, ${MANAGER_ID}))
| STATS managerKey = LAST(managerKey, event.ingested) BY targetEntityId
| MV_EXPAND managerKey
| EVAL actorUserId = CONCAT("user:", managerKey, "@workday")
| WHERE COALESCE(actorUserId, "") != ""
    AND actorUserId != "user:@workday"
    AND actorUserId RLIKE ".+:.+@.+"
| STATS supervises = VALUES(targetEntityId) BY actorUserId, managerKey
| WHERE managerKey IN (${PAGE_VALUE_PLACEHOLDERS})
| DROP managerKey`,
    pageValuesAsParams: true,
    rowLimit: {
      rows: PAGE_SIZE * 2,
      reason:
        'A page returns one row per manager email and manager id it holds, so at most twice the page size.',
    },
  },
};

/**
 * Finds the manager each worker reports to in the Workday user inventory and writes the workers to
 * their manager in the Entity Store, after clearing the relationships of the previous run.
 * Installed once per space on demand, bound to the Entity Store maintainers service account: its
 * scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
  SUPERVISES_WORKDAY_CONFIG
);
