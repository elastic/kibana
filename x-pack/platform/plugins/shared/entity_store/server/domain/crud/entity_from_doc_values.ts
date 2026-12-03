/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import { ENTITY_ID_FIELD } from '../../../common/domain/definitions/common_fields';
import { AssetCriticalityLevelEnum } from '../../../common/domain/definitions/entity.gen';
import type { AssetCriticalityLevel } from '../../../common/domain/definitions/entity.gen';

const RESOLVED_TO_FIELD = 'entity.relationships.resolution.resolved_to';
const CRITICALITY_FIELD = 'asset.criticality';
const WATCHLISTS_FIELD = 'entity.attributes.watchlists';

/** Keyword fields of the latest index that `listEntityRiskInputs` reads from doc values. */
export const ENTITY_RISK_INPUT_FIELDS: readonly string[] = [
  ENTITY_ID_FIELD,
  RESOLVED_TO_FIELD,
  CRITICALITY_FIELD,
  WATCHLISTS_FIELD,
];

/** The part of an entity that risk scoring reads, assignable to the partial `Entity`. */
export interface EntityRiskInput {
  entity: {
    id: string;
    attributes?: { watchlists?: string[] };
    relationships?: { resolution?: { resolved_to?: string } };
  };
  asset?: { criticality?: AssetCriticalityLevel };
}

/** Returns `undefined` for a hit without a single `entity.id`. */
export function buildEntityRiskInputFromDocValues(
  fields: SearchHit['fields']
): EntityRiskInput | undefined {
  const id = singleString(fields?.[ENTITY_ID_FIELD]);
  if (id === undefined) {
    return undefined;
  }

  const resolvedTo = singleString(fields?.[RESOLVED_TO_FIELD]);
  const criticality = singleString(fields?.[CRITICALITY_FIELD]);
  const watchlists = strings(fields?.[WATCHLISTS_FIELD]);

  return {
    entity: {
      id,
      ...(watchlists.length === 0 ? {} : { attributes: { watchlists } }),
      ...(resolvedTo === undefined
        ? {}
        : { relationships: { resolution: { resolved_to: resolvedTo } } }),
    },
    // The `_source` path passes any criticality string through and consumers ignore unknown levels.
    ...(criticality !== undefined && isCriticalityLevel(criticality)
      ? { asset: { criticality } }
      : {}),
  };
}

// Elasticsearch returns keyword doc values sorted and deduplicated, so a hit with several values
// does not reveal which one was stored.
function singleString(values: unknown): string | undefined {
  return Array.isArray(values) && values.length === 1 && isString(values[0])
    ? values[0]
    : undefined;
}

function strings(values: unknown): string[] {
  return Array.isArray(values) ? values.filter(isString) : [];
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

const CRITICALITY_LEVELS: ReadonlySet<string> = new Set(Object.values(AssetCriticalityLevelEnum));

function isCriticalityLevel(value: string): value is AssetCriticalityLevel {
  return CRITICALITY_LEVELS.has(value);
}
