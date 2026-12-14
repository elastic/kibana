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
  getAnyFieldExistsFilter,
  getAnyFieldNonEmptyFilter,
  LATEST_ENTITIES_INDEX,
  SEEN_SINCE_LAST_RUN,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID =
  'system-entity-store-relationships-administers-active-directory';

const MANAGED_HOST_NAMES = 'entity.relationships.administers.raw_identifiers.host.name';

export const ADMINISTERS_ACTIVE_DIRECTORY_CONFIG: RelationshipWorkflowConfig = {
  key: 'administers_active_directory',
  maintainerId: 'administers',
  integrationId: 'entityanalytics_ad',
  label: 'administers (Active Directory)',
  description:
    'Finds the hosts each Active Directory entity of the Entity Store is recorded as managing and writes them to the entity as administers relationships.',
  relationships: ['administers'],
  source: {
    index: LATEST_ENTITIES_INDEX,
    actorFields: ['entity.id'],
    comment:
      'An Active Directory entity that names a host it manages. Only the host name is read: the host id of Active Directory is a distinguished name, which is not what a host entity id is made of.',
    filters: [
      getAnyFieldNonEmptyFilter(['entity.id']),
      { term: { 'entity.source': 'entityanalytics_ad' } },
      getAnyFieldExistsFilter([MANAGED_HOST_NAMES]),
    ],
  },
  window: SEEN_SINCE_LAST_RUN,
  validateTargetIds: true,
  targets: {
    comment:
      'The entity is the actor: its id is already an entity id, of a user or of a host. A host name it holds becomes a host entity id by its prefix. The names are expanded before they are prefixed, because CONCAT returns null for several values. No entity id is derived from the fields of a document here, so this is the Elasticsearch step, and the query sets `unmapped_fields` itself.',
    where: `(${MANAGED_HOST_NAMES} IS NOT NULL)
    AND entity.source == "entityanalytics_ad"`,
    commands: `| EVAL actorUserId = entity.id
| EVAL rawKey0 = ${MANAGED_HOST_NAMES}
| MV_EXPAND rawKey0
| EVAL t0 = CONCAT("host:", rawKey0)
| EVAL targetEntityId = t0
| WHERE COALESCE(targetEntityId, "") != "" AND targetEntityId RLIKE ".+:.+"
| STATS administers = VALUES(targetEntityId) BY actorUserId
| WHERE COALESCE(actorUserId, "") != ""`,
  },
};

/**
 * Finds the hosts each Active Directory entity of the Entity Store is recorded as managing and
 * writes them to the entity. Installed once per space on demand, bound to the Entity Store
 * maintainers service account: its scheduled trigger needs a space, and its runs read and write as
 * that account.
 */
export const ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW =
  defineRelationshipWorkflow(
    ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
    ADMINISTERS_ACTIVE_DIRECTORY_CONFIG
  );
