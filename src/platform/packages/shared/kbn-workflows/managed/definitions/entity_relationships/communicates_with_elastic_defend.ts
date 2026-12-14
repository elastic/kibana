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
  SUCCESSFUL_OUTCOME_FILTER,
  USER_ACTOR,
  USER_ID_FIELDS,
  USER_ID_FILTER,
  USER_OF_EVENT_COMMENT,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID =
  'system-entity-store-relationships-communicates-with-elastic-defend';

export const COMMUNICATES_WITH_ELASTIC_DEFEND_CONFIG: RelationshipWorkflowConfig = {
  key: 'communicates_with_elastic_defend',
  maintainerId: 'communicates_with',
  integrationId: 'elastic_defend',
  label: 'communicates_with (Elastic Defend)',
  description:
    'Finds the hosts each user logged on to in Elastic Defend events and writes them to the Entity Store as communicates_with relationships.',
  relationships: ['communicates_with'],
  source: {
    index: 'logs-endpoint.events.security',
    actorFields: USER_ID_FIELDS,
    comment: 'A successful logon that carries a user entity id and a host entity id.',
    filters: [
      USER_ID_FILTER,
      HOST_ID_FILTER,
      { term: { 'event.action': 'log_on' } },
      SUCCESSFUL_OUTCOME_FILTER,
    ],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment: USER_OF_EVENT_COMMENT,
    where: `event.action == "log_on"
    AND process.Ext.session_info.logon_type IN ("RemoteInteractive", "Interactive", "Network")
    AND event.outcome == "success"`,
    entityIds: [USER_ACTOR, HOST_TARGETS],
    commands: getTargetsByActorCommands('communicates_with'),
  },
};

/**
 * Finds the hosts each user logged on to in Elastic Defend events and writes them to the Entity
 * Store. Installed once per space on demand, bound to the Entity Store maintainers service
 * account: its scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW =
  defineRelationshipWorkflow(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
    COMMUNICATES_WITH_ELASTIC_DEFEND_CONFIG
  );
