/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineRelationshipWorkflow } from './define_relationship_workflow';
import {
  getTargetsByActorCommands,
  HOST_ID_FILTER,
  HOST_TARGETS,
  LOOKBACK_30_DAYS,
  USER_ACTOR,
  USER_ID_FIELDS,
  USER_ID_FILTER,
  USER_OF_EVENT_COMMENT,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID =
  'system-entity-store-relationships-communicates-with-jamf-pro';

export const COMMUNICATES_WITH_JAMF_PRO_CONFIG: RelationshipWorkflowConfig = {
  key: 'communicates_with_jamf_pro',
  maintainerId: 'communicates_with',
  integrationId: 'jamf_pro',
  label: 'communicates_with (Jamf Pro)',
  description:
    'Finds the hosts each user logged in to in Jamf Pro events and writes them to the Entity Store as communicates_with relationships.',
  relationships: ['communicates_with'],
  source: {
    index: 'logs-jamf_pro.events',
    actorFields: USER_ID_FIELDS,
    comment: 'A login that carries a user entity id and a host entity id.',
    filters: [USER_ID_FILTER, HOST_ID_FILTER, { term: { 'event.action': 'UserLogin' } }],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment: USER_OF_EVENT_COMMENT,
    where: `event.action == "UserLogin"
    AND user.name IS NOT NULL`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    commands: getTargetsByActorCommands('communicates_with'),
  },
};

/**
 * Finds the hosts each user logged in to in Jamf Pro events and writes them to the Entity Store.
 * Installed once per space on demand, bound to the Entity Store maintainers service account: its
 * scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  COMMUNICATES_WITH_JAMF_PRO_CONFIG
);
