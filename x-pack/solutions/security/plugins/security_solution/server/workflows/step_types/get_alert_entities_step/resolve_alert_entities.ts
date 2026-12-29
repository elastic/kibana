/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { ALERT_ENTITY_ID } from '../../../../common/field_maps/field_names';
import { nameFromFields } from './name_from_fields';
import type { AlertEntityType, FoundAlertEntities, FoundAlertEntity } from './types';

/** The alert fields a display name is read from; see `nameFromFields`. */
export const NAME_FIELDS = ['host.name', 'user.name', 'service.name'] as const;

/** The `fields` to request next to `_source`: the display names and the stamped entity ids. */
export const REQUESTED_FIELDS = [...NAME_FIELDS, ALERT_ENTITY_ID] as const;

/** The `_source` to request: only what the in-memory EUID evaluation of the types can read. */
export const sourceFieldsFor = (entityTypes: readonly AlertEntityType[]): string[] => [
  ...new Set(
    entityTypes.flatMap((entityType) => {
      const { identitySourceFields, evaluationSourceFields } = euid.getEuidSourceFields(
        getBuiltInEntityDefinition(entityType)
      );
      return [...identitySourceFields, ...evaluationSourceFields];
    })
  ),
];

export interface AlertHit {
  fields?: Record<string, unknown>;
  _source?: unknown;
}

const stampedEntityId = (
  fields: Record<string, unknown> | undefined,
  entityType: AlertEntityType
): string | undefined => {
  const stamped = fields?.[ALERT_ENTITY_ID];
  const ids = Array.isArray(stamped) ? stamped : [stamped];
  const prefix = `${entityType}:`;

  return ids.find((id): id is string => typeof id === 'string' && id.startsWith(prefix));
};

/**
 * The entities of one type the alerts reference, ranked by alert count. Each id is the one rule-time
 * enrichment stamped on the alert (`kibana.alert.entity.id`); an alert without a stamp gets it
 * computed in memory the way the enrichment computes it, so both give the same id.
 *
 * `hits` must be newest first: an entity's name comes from the first alert that references it.
 */
export const resolveAlertEntities = ({
  entityTypes,
  hits,
}: {
  entityTypes: readonly AlertEntityType[];
  hits: readonly AlertHit[];
}): FoundAlertEntities[] =>
  entityTypes.map((entityType) => {
    const definition = getBuiltInEntityDefinition(entityType);
    const byId = new Map<string, FoundAlertEntity>();

    for (const { fields, _source: source } of hits) {
      const id =
        stampedEntityId(fields, entityType) ??
        (source == null ? undefined : euid.getEuidFromObjectForSearch(definition, source));
      const found = id == null ? undefined : byId.get(id);

      if (id != null && found == null) {
        byId.set(id, {
          count: 1,
          id,
          name: nameFromFields({ entityId: id, entityType, fields }),
          type: entityType,
        });
      } else if (found != null) {
        found.count += 1;
      }
    }

    return { entities: [...byId.values()], total: byId.size };
  });
