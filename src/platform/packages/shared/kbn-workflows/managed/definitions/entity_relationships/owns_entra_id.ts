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
  LOOKBACK_30_DAYS,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

export const ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID =
  'system-entity-store-relationships-owns-entra-id';

const OWNER_MAIL = 'device.registered_owners.mail';
const OWNER_ID = 'device.registered_owners.id';
const OWNER_PRINCIPAL_NAME = 'device.registered_owners.user_principal_name';
const OWNER_FIELDS = [OWNER_MAIL, OWNER_ID, OWNER_PRINCIPAL_NAME];

export const OWNS_ENTRA_ID_CONFIG: RelationshipWorkflowConfig = {
  key: 'owns_entra_id',
  maintainerId: 'owns',
  integrationId: 'entityanalytics_entra_id',
  label: 'owns (Entra ID)',
  description:
    'Finds the registered owners of each device in the Entra ID device inventory and writes the devices to their owners in the Entity Store as owns relationships.',
  relationships: ['owns'],
  source: {
    index: 'logs-entityanalytics_entra_id.device',
    actorFields: OWNER_FIELDS,
    comment:
      'A device that names an owner. An owner is listed in each field it has a value for, so each value is its own bucket of a page.',
    filters: [
      getAnyFieldNonEmptyFilter(OWNER_FIELDS),
      { exists: { field: 'host.id' } },
      getAnyFieldExistsFilter(OWNER_FIELDS),
    ],
  },
  window: LOOKBACK_30_DAYS,
  targets: {
    comment:
      'A document names the owners of its own device, so the device is the target and each owner is an actor. An owner is keyed by its mail, its id and its user principal name, whichever the document holds: the three fields list their values independently, so the values are joined and expanded instead of ranked. A key that is not the id of an entity is counted as not in the store. The filter also matches devices through a value of another page, so a page can return owners it did not ask for. Both entity ids are made from one field each, not derived as the Entity Store derives them, so this is the Elasticsearch step, and the query sets `unmapped_fields` itself.',
    where: `host.id IS NOT NULL
    AND (${OWNER_MAIL} IS NOT NULL OR ${OWNER_ID} IS NOT NULL OR ${OWNER_PRINCIPAL_NAME} IS NOT NULL)`,
    commands: `| EVAL targetEntityId = CONCAT("host:", TO_STRING(host.id))
| EVAL mailAndId = CASE(${OWNER_MAIL} IS NULL, ${OWNER_ID}, ${OWNER_ID} IS NULL, ${OWNER_MAIL}, MV_APPEND(${OWNER_MAIL}, ${OWNER_ID}))
| EVAL ownerKey = CASE(mailAndId IS NULL, ${OWNER_PRINCIPAL_NAME}, ${OWNER_PRINCIPAL_NAME} IS NULL, mailAndId, MV_APPEND(mailAndId, ${OWNER_PRINCIPAL_NAME}))
| MV_EXPAND ownerKey
| EVAL actorUserId = CONCAT("user:", ownerKey, "@entra_id")
| WHERE COALESCE(actorUserId, "") != ""
    AND actorUserId != "user:@entra_id"
    AND actorUserId RLIKE ".+:.+@.+"
| STATS owns = VALUES(targetEntityId) BY actorUserId`,
  },
};

/**
 * Finds the registered owners of each device in the Entra ID device inventory and writes the
 * devices to their owners in the Entity Store. Installed once per space on demand, bound to the
 * Entity Store maintainers service account: its scheduled trigger needs a space, and its runs read
 * and write as that account.
 */
export const ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW = defineRelationshipWorkflow(
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  OWNS_ENTRA_ID_CONFIG
);
