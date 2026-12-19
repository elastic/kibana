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

export const ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID =
  'system-entity-store-relationships-owns-okta';

const OWNED_HOST_IDS = 'entity.relationships.owns.raw_identifiers.host.id';

export const OWNS_OKTA_CONFIG: RelationshipWorkflowConfig = {
  key: 'owns_okta',
  maintainerId: 'owns',
  integrationId: 'entityanalytics_okta',
  label: 'owns (Okta)',
  description:
    'Finds the devices each Okta entity of the Entity Store is recorded as owning and writes them to the entity as owns relationships.',
  relationships: ['owns'],
  source: {
    index: LATEST_ENTITIES_INDEX,
    actorFields: ['entity.id'],
    comment: 'An Okta entity that names a device it owns, by the id of the device.',
    filters: [
      getAnyFieldNonEmptyFilter(['entity.id']),
      { term: { 'entity.source': 'entityanalytics_okta' } },
      getAnyFieldExistsFilter([OWNED_HOST_IDS]),
    ],
  },
  window: SEEN_SINCE_LAST_RUN,
  validateTargetIds: true,
  targets: {
    comment:
      'The entity is the actor: its id is already an entity id. A device id it holds becomes a host entity id by its prefix. The ids are expanded before they are prefixed, because CONCAT returns null for several values. No entity id is derived from the fields of a document here, so this is the Elasticsearch step, and the query sets `unmapped_fields` itself.',
    where: `(${OWNED_HOST_IDS} IS NOT NULL)
    AND entity.source == "entityanalytics_okta"`,
    commands: `| EVAL actorUserId = entity.id
| EVAL rawKey0 = ${OWNED_HOST_IDS}
| MV_EXPAND rawKey0
| EVAL t0 = CONCAT("host:", rawKey0)
| EVAL targetEntityId = t0
| WHERE COALESCE(targetEntityId, "") != "" AND targetEntityId RLIKE ".+:.+"
| STATS owns = VALUES(targetEntityId) BY actorUserId
| WHERE COALESCE(actorUserId, "") != ""`,
  },
};

/**
 * Finds the devices each Okta entity of the Entity Store is recorded as owning and writes them to
 * the entity. Installed once per space on demand, bound to the Entity Store maintainers service
 * account: its scheduled trigger needs a space, and its runs read and write as that account.
 */
export const ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  OWNS_OKTA_CONFIG
);
