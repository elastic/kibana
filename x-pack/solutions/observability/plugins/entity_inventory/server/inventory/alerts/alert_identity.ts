/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import { InventoryDefinitionError } from '../generator';

/** Where a classic (alerting v1) alert stores the value of each field its rule grouped by. */
export const CLASSIC_ALERT_GROUPING_PREFIX = 'kibana.alert.grouping.';

// The keys of an identity that name a document field: `{ field }` and `singleField`.
const FIELD_KEYS = new Set(['field', 'singleField']);

const prefixFields = (node: unknown, prefix: string): unknown => {
  if (Array.isArray(node)) {
    return node.map((item) => prefixFields(item, prefix));
  }
  if (node !== null && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        FIELD_KEYS.has(key) && typeof value === 'string'
          ? `${prefix}${value}`
          : prefixFields(value, prefix),
      ])
    );
  }
  return node;
};

const assertReadableIdentity = (definition: EntityDefinitionWithoutId): void => {
  const { identityField } = definition;
  if ('fieldEvaluations' in identityField && (identityField.fieldEvaluations ?? []).length > 0) {
    throw new InventoryDefinitionError(
      `the identity of "${definition.type}" uses fieldEvaluations, which alerts cannot be joined on yet`
    );
  }
};

const renameIdentityFields = (
  definition: EntityDefinitionWithoutId,
  prefix: string
): EntityDefinitionWithoutId => {
  assertReadableIdentity(definition);
  return {
    ...definition,
    identityField: prefixFields(
      definition.identityField,
      prefix
    ) as EntityDefinitionWithoutId['identityField'],
  };
};

/**
 * Returns the definition with every identity field renamed to the column a classic alert stores
 * that field's value in, so the entity store's own id and presence logic runs unchanged over the
 * alert index and yields the same `entity.id` the list query yields for the entity.
 *
 * Throws an {@link InventoryDefinitionError} for an identity with `fieldEvaluations`: those derive
 * the id from computed columns an alert does not carry, so renaming their sources is not enough.
 */
export const toClassicAlertDefinition = (
  definition: EntityDefinitionWithoutId
): EntityDefinitionWithoutId => renameIdentityFields(definition, CLASSIC_ALERT_GROUPING_PREFIX);

/**
 * The column an alerting v2 count query gives the value it extracts for an identity field. v2 keeps
 * no per-field column: the group values live in the flattened `data` of the rule event, so the
 * query extracts each one into a column of this name.
 */
export const V2_ALERT_GROUPING_PREFIX = 'rule_event.group.';

/** The result of reading an identity for alerting v2 events. */
export interface V2AlertIdentity {
  /** The definition with every identity field renamed to its extracted column. */
  definition: EntityDefinitionWithoutId;
  /** The distinct identity fields, as they are named inside an event's `data`. */
  fields: string[];
}

const collectFields = (node: unknown, found: Set<string>): void => {
  if (Array.isArray(node)) {
    node.forEach((item) => collectFields(item, found));
  } else if (node !== null && typeof node === 'object') {
    Object.entries(node).forEach(([key, value]) => {
      if (FIELD_KEYS.has(key) && typeof value === 'string') {
        found.add(value);
      } else {
        collectFields(value, found);
      }
    });
  }
};

/**
 * Reads an identity for alerting v2 events: the fields the query must extract from `data`, and the
 * definition renamed to the columns they are extracted into. Throws an
 * {@link InventoryDefinitionError} for an identity with `fieldEvaluations`, as
 * {@link toClassicAlertDefinition} does.
 */
export const toV2AlertIdentity = (definition: EntityDefinitionWithoutId): V2AlertIdentity => {
  const renamed = renameIdentityFields(definition, V2_ALERT_GROUPING_PREFIX);
  const found = new Set<string>();
  collectFields(definition.identityField, found);
  return { definition: renamed, fields: [...found] };
};
