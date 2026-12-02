/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DynamicAttribute,
  DynamicMetric,
  DynamicMetricAgg,
  DynamicMetricUnit,
  EntityDefinitionWithoutId,
} from '@kbn/entity-store/common';
import type { OutputColumnKind } from '../../../common';
import { getDynamicBlock } from './dynamic';
import { InventoryDefinitionError } from './errors';
import type { IdentityPlan } from './identity';
import { ENTITY_ID_COLUMN } from './identity';
import { listMetricsUnsupportedOnEngine } from './metrics/utils';
import type { QueryPlan } from './types';

/** The column holding the newest `@timestamp` of an entity. */
export const LAST_SEEN_COLUMN = 'last_seen';

/** One column of the inventory output. */
export interface OutputColumn {
  name: string;
  kind: OutputColumnKind;
  /** Attributes and metrics: plan index to the source field read in that plan. */
  fieldByPlan?: Record<number, string>;
  /** Metrics only: the aggregate every source declared for this column. */
  agg?: DynamicMetricAgg;
  /** Metrics only: optional unit for client formatting. */
  unit?: DynamicMetricUnit;
}

const RESERVED_COLUMNS: ReadonlySet<string> = new Set([ENTITY_ID_COLUMN, LAST_SEEN_COLUMN]);

/**
 * Rejects attribute/metric names that collide with inventory output columns, identity fields, or
 * identity-compiler helpers. The entity-store schema also reserves some of these for metrics at
 * registration; attributes and helper-column names are enforced here because the schema does not.
 */
const assertSafeOutputName = (
  name: string,
  kind: 'attribute' | 'metric',
  definitionType: string,
  identityFields: ReadonlySet<string>,
  helperColumnNames: ReadonlySet<string>
): void => {
  if (RESERVED_COLUMNS.has(name)) {
    throw new InventoryDefinitionError(
      `${kind} name "${name}" is reserved by the inventory query generator for its own output column`
    );
  }
  if (helperColumnNames.has(name)) {
    throw new InventoryDefinitionError(
      `${kind} name "${name}" is a column the identity compiler generates for definition "${definitionType}"`
    );
  }
  if (identityFields.has(name)) {
    throw new InventoryDefinitionError(
      `${kind} name "${name}" collides with an identity field of definition "${definitionType}"`
    );
  }
};

/**
 * Builds the ordered output columns from the resolved identity: `entity.id`, the identity fields
 * other than `entity.id`, the attributes in source order, the metrics in definition order (one
 * column per name), then `last_seen`. The columns and their errors come from the definition's
 * sources, so they never depend on which plans exist; the plans only record the field each reads.
 */
export const buildColumns = (
  definition: EntityDefinitionWithoutId,
  plans: ReadonlyArray<Pick<QueryPlan, 'index' | 'attributes' | 'metrics'>>,
  { groupingFields, helperColumns }: IdentityPlan
): OutputColumn[] => {
  const { sources } = getDynamicBlock(definition);
  // Plans put a source's unfiltered metrics before its filtered ones, so plan order is not the
  // order the definition declares; `types` and `_list` must both follow the declaration.
  const declaredMetricNames = [
    ...new Set(sources.flatMap(({ metrics = [] }) => metrics.map(({ name }) => name))),
  ];
  const identityFields = new Set(groupingFields);
  const helperColumnNames = new Set(helperColumns);
  const attributeColumns = new Map<string, Record<number, string>>();
  const metricColumns = new Map<
    string,
    { fieldByPlan: Record<number, string>; agg: DynamicMetricAgg; unit?: DynamicMetricUnit }
  >();

  // Without a plan index the entry only declares its columns; with one it also records the fields.
  const addColumns = (
    attributes: readonly DynamicAttribute[],
    metrics: readonly DynamicMetric[],
    index?: number
  ): void => {
    attributes.forEach(({ name, field }) => {
      assertSafeOutputName(name, 'attribute', definition.type, identityFields, helperColumnNames);
      if (metricColumns.has(name)) {
        throw new InventoryDefinitionError(
          `attribute name "${name}" collides with a metric of definition "${definition.type}"`
        );
      }
      const fieldByPlan = attributeColumns.get(name) ?? {};
      if (index !== undefined) {
        fieldByPlan[index] = field;
      }
      attributeColumns.set(name, fieldByPlan);
    });

    metrics.forEach(({ name, field, agg, unit }) => {
      assertSafeOutputName(name, 'metric', definition.type, identityFields, helperColumnNames);
      if (attributeColumns.has(name)) {
        throw new InventoryDefinitionError(
          `metric name "${name}" collides with an attribute of definition "${definition.type}"`
        );
      }
      const prior = metricColumns.get(name) ?? { fieldByPlan: {}, agg, unit };
      if (prior.agg !== agg || prior.unit !== unit) {
        throw new InventoryDefinitionError(
          `metric "${name}" must keep the same agg and unit across plans of definition "${definition.type}"`
        );
      }
      if (index !== undefined) {
        prior.fieldByPlan[index] = field;
      }
      metricColumns.set(name, prior);
    });
  };

  sources.forEach(({ attributes = [], metrics = [] }) => addColumns(attributes, metrics));
  plans.forEach(({ index, attributes, metrics }) => addColumns(attributes, metrics, index));

  return [
    { name: ENTITY_ID_COLUMN, kind: 'id' },
    // An identity field named `entity.id` is already the id column; list it once.
    ...groupingFields
      .filter((name) => name !== ENTITY_ID_COLUMN)
      .map((name): OutputColumn => ({ name, kind: 'identity' })),
    ...[...attributeColumns].map(([name, fieldByPlan]): OutputColumn => ({
      name,
      kind: 'attribute',
      fieldByPlan,
    })),
    ...declaredMetricNames.flatMap((name): OutputColumn[] => {
      const metricColumn = metricColumns.get(name);
      if (metricColumn === undefined) {
        return [];
      }
      const { fieldByPlan, agg, unit } = metricColumn;
      return [
        {
          name,
          kind: 'metric',
          fieldByPlan,
          agg,
          ...(unit !== undefined ? { unit } : {}),
        },
      ];
    }),
    { name: LAST_SEEN_COLUMN, kind: 'last_seen' },
  ];
};

/**
 * The field a plan reads for a column, for a column the inventory can filter on: an attribute reads
 * the field its source declares, and an identity column is its own field in every plan. `undefined`
 * when the column does not exist, is neither, or the plan carries no field for it.
 */
export const fieldOfColumn = (
  columns: OutputColumn[],
  name: string,
  plan: Pick<QueryPlan, 'index'>
): string | undefined => {
  const column = columns.find((candidate) => candidate.name === name);
  if (column?.kind === 'attribute') {
    return column.fieldByPlan?.[plan.index];
  }
  return column?.kind === 'identity' ? column.name : undefined;
};

/**
 * Names of the columns a plan produces, in column order. Attributes/metrics the plan does not carry
 * are left out; metrics the plan's engine cannot compute (rates under `FROM`) are left out too.
 */
export const planColumnNames = (columns: OutputColumn[], plan: QueryPlan): string[] => {
  const unsupportedMetricNames = new Set(
    listMetricsUnsupportedOnEngine(plan.metrics, plan.engine).map(({ name }) => name)
  );
  return columns
    .filter(({ kind, name, fieldByPlan }) => {
      if (kind === 'attribute') {
        return fieldByPlan?.[plan.index] !== undefined;
      }
      if (kind === 'metric') {
        return fieldByPlan?.[plan.index] !== undefined && !unsupportedMetricNames.has(name);
      }
      return true;
    })
    .map(({ name }) => name);
};
