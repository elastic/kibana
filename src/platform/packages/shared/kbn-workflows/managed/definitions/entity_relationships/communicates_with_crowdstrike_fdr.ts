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
  EXCLUDED_USER_NAMES,
  getAnyFieldNonEmptyFilter,
  getTargetsByActorCommands,
  HOST_ID_FILTER,
  HOST_SCOPED_USER_COMMENT,
  HOST_TARGETS,
  LOOKBACK_30_DAYS,
  SUCCESSFUL_OUTCOME_FILTER,
  toEsqlList,
  USER_ACTOR,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID =
  'system-entity-store-relationships-communicates-with-crowdstrike-fdr';

export const COMMUNICATES_WITH_CROWDSTRIKE_FDR_CONFIG: RelationshipWorkflowConfig = {
  key: 'communicates_with_crowdstrike_fdr',
  maintainerId: 'communicates_with',
  integrationId: 'crowdstrike_fdr',
  label: 'communicates_with (CrowdStrike FDR)',
  description:
    'Finds the hosts each user logged on to in CrowdStrike FDR events and writes them to the Entity Store as communicates_with relationships.',
  relationships: ['communicates_with'],
  source: {
    index: 'logs-crowdstrike.fdr',
    actorFields: ['user.name'],
    comment: 'A successful logon that carries a user name and a host entity id.',
    filters: [
      getAnyFieldNonEmptyFilter(['user.name']),
      HOST_ID_FILTER,
      { terms: { 'event.action': ['UserLogon'] } },
      SUCCESSFUL_OUTCOME_FILTER,
    ],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment: HOST_SCOPED_USER_COMMENT,
    where: `event.action == "UserLogon"
    AND MV_CONTAINS(TO_STRING(event.category), "authentication")
    AND (crowdstrike.LogonType IS NULL OR NOT crowdstrike.LogonType IN ("3", "4", "5", "8"))
    AND event.outcome == "success"
    AND NOT user.name IN (${toEsqlList(EXCLUDED_USER_NAMES)})
    AND NOT user.name LIKE "*$"`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    hostScopedUsers: true,
    commands: getTargetsByActorCommands('communicates_with'),
  },
};

/**
 * Finds the hosts each user logged on to in CrowdStrike FDR events and writes them to the Entity
 * Store. Installed once per space on demand, bound to the Entity Store maintainers service
 * account: its scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW =
  defineRelationshipWorkflow(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
    COMMUNICATES_WITH_CROWDSTRIKE_FDR_CONFIG
  );
