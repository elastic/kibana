/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getAnyFieldExistsFilter,
  getAnyFieldNonEmptyFilter,
  LATEST_ENTITIES_INDEX,
  SEEN_SINCE_LAST_RUN,
  toEsqlList,
} from './generator/query_parts';
import type { RelationshipWorkflowConfig } from './generator/types';

const REPORTS = 'entity.relationships.supervises.raw_identifiers';
const REPORT_EMAILS = `${REPORTS}.user.email`;
const REPORT_IDS = `${REPORTS}.user.id`;
const REPORT_NAMES = `${REPORTS}.user.name`;

/**
 * Returns the config of a supervises workflow whose source is the entities of an identity
 * provider, which hold the direct reports of each manager as raw identifiers.
 */
export const getSupervisesEntitySourceConfig = ({
  key,
  integrationId,
  integrationName,
  entitySources,
  namespace,
}: {
  key: string;
  integrationId: string;
  integrationName: string;
  /** The `entity.source` values of the integration: its module, and its dataset where the module is absent. */
  entitySources: readonly string[];
  /** Ends the entity id of a user of the integration: `user:<id>@<namespace>`. */
  namespace: string;
}): RelationshipWorkflowConfig => ({
  key,
  maintainerId: 'supervises',
  integrationId,
  label: `supervises (${integrationName})`,
  description: `Finds the users each ${integrationName} entity of the Entity Store is recorded as managing and writes them to the entity as supervises relationships.`,
  relationships: ['supervises'],
  source: {
    index: LATEST_ENTITIES_INDEX,
    actorFields: ['entity.id'],
    comment: `A ${integrationName} entity that names a user it manages, by email, id or name.`,
    filters: [
      getAnyFieldNonEmptyFilter(['entity.id']),
      { terms: { 'entity.source': entitySources } },
      getAnyFieldExistsFilter([REPORT_EMAILS, REPORT_IDS, REPORT_NAMES]),
    ],
  },
  window: SEEN_SINCE_LAST_RUN,
  validateTargetIds: true,
  targets: {
    comment:
      'The entity is the actor: its id is already an entity id. Each email, id and name it holds for a direct report becomes a user entity id of the integration. The three fields are joined before they are expanded, each only when it has a value, because MV_APPEND returns null for a null argument, and an empty value is dropped before it is made into an id. No entity id is derived from the fields of a document here, so this is the Elasticsearch step, and the query sets `unmapped_fields` itself.',
    where: `(${REPORT_EMAILS} IS NOT NULL OR ${REPORT_IDS} IS NOT NULL OR ${REPORT_NAMES} IS NOT NULL)
    AND entity.source IN (${toEsqlList(entitySources)})`,
    commands: `| EVAL actorUserId = entity.id
| EVAL rawTargetKey = CASE(${REPORT_EMAILS} IS NULL, ${REPORT_IDS}, ${REPORT_IDS} IS NULL, ${REPORT_EMAILS}, MV_APPEND(${REPORT_EMAILS}, ${REPORT_IDS}))
| EVAL rawTargetKey = CASE(${REPORT_NAMES} IS NULL, rawTargetKey, rawTargetKey IS NULL, ${REPORT_NAMES}, MV_APPEND(rawTargetKey, ${REPORT_NAMES}))
| MV_EXPAND rawTargetKey
| WHERE rawTargetKey != ""
| EVAL targetEntityId = CONCAT("user:", rawTargetKey, "@${namespace}")
| WHERE COALESCE(targetEntityId, "") != ""
    AND targetEntityId != "user:@${namespace}"
    AND targetEntityId RLIKE ".+:.+@.+"
| STATS supervises = VALUES(targetEntityId) BY actorUserId
| WHERE COALESCE(actorUserId, "") != ""`,
  },
});
