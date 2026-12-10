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

export const ENTITY_RISK_INPUT_FIELDS: readonly string[] = [
  ENTITY_ID_FIELD,
  RESOLVED_TO_FIELD,
  CRITICALITY_FIELD,
  WATCHLISTS_FIELD,
];

export interface EntityRiskInput {
  entity: {
    id: string;
    attributes?: { watchlists?: string[] };
    relationships?: { resolution?: { resolved_to?: string } };
  };
  asset?: { criticality?: AssetCriticalityLevel };
}

/** Returns `undefined` when the hit does not have exactly one `entity.id`. */
export function buildEntityRiskInputFromDocValues(
  fields: SearchHit['fields']
): EntityRiskInput | undefined {
  const id = singleString(fields?.[ENTITY_ID_FIELD]);
  if (id === undefined) {
    return undefined;
  }

  const input: EntityRiskInput = { entity: { id } };

  const watchlists = strings(fields?.[WATCHLISTS_FIELD]);
  if (watchlists.length > 0) {
    input.entity.attributes = { watchlists };
  }

  const resolvedTo = singleString(fields?.[RESOLVED_TO_FIELD]);
  if (resolvedTo !== undefined) {
    input.entity.relationships = { resolution: { resolved_to: resolvedTo } };
  }

  const criticality = criticalityLevel(fields?.[CRITICALITY_FIELD]);
  if (criticality !== undefined) {
    input.asset = { criticality };
  }

  return input;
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

const CRITICALITY_LEVELS = Object.values(AssetCriticalityLevelEnum);

function criticalityLevel(values: unknown): AssetCriticalityLevel | undefined {
  const value = singleString(values);
  return CRITICALITY_LEVELS.find((level) => level === value);
}
