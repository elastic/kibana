/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicMetricAgg } from '@kbn/entity-store/common';
import { ENTITY_ID_COLUMN } from '../generator';
import type { OutputColumn } from '../generator';
import type { ESQLValue, InventoryRow } from '../../../common';
import type { MergeResult, PlanResult } from './types';
import { hasValue, isNewer, lastSeenInstant } from './utils';

// Column names are authored data and may be `constructor` or `__proto__`, so the accumulator is a
// Map, not an object whose inherited members would read as values; objects are built at the end.
interface EntityState {
  row: Map<string, ESQLValue>;
  /** Attribute or metric column to the index pattern of the source that supplied its value. */
  provenance: Map<string, string>;
  lastSeen: number | null;
  /** Attribute column to the `last_seen` of the row that supplied its value. */
  attributeSeen: Map<string, number | null>;
}

const COUNT_AGGS: ReadonlySet<DynamicMetricAgg> = new Set(['count', 'count_distinct']);

const mergeInto = (
  state: EntityState,
  row: InventoryRow,
  columns: OutputColumn[],
  indexPattern: string
): void => {
  const rowSeen = lastSeenInstant(row);
  columns.forEach(({ name, kind, agg }) => {
    const value = Object.hasOwn(row, name) ? row[name] : undefined;
    if (!hasValue(value)) {
      return;
    }
    const current = state.row.get(name);
    if (kind === 'attribute') {
      // Compared with the row that supplied the current value, not the entity's newest row, so a
      // newer row without the attribute does not block an older row that has it.
      if (!hasValue(current) || isNewer(rowSeen, state.attributeSeen.get(name) ?? null)) {
        state.row.set(name, value);
        state.attributeSeen.set(name, rowSeen);
        state.provenance.set(name, indexPattern);
      }
      return;
    }
    if (kind === 'last_seen') {
      if (!hasValue(current) || isNewer(rowSeen, state.lastSeen)) {
        state.row.set(name, value);
        state.lastSeen = rowSeen;
      }
      return;
    }
    // Metrics, id, and identity: first non-null in plan order; null never clobbers. A count of 0
    // yields to a later non-zero count: a source can miss things that exist, but cannot count
    // things that do not. Only a metric records the index pattern of its plan in provenance.
    if (kind === 'metric' || kind === 'id' || kind === 'identity') {
      const zeroCountYields =
        kind === 'metric' &&
        agg !== undefined &&
        COUNT_AGGS.has(agg) &&
        current === 0 &&
        value !== 0;
      if (!hasValue(current) || zeroCountYields) {
        state.row.set(name, value);
        if (kind === 'metric') {
          state.provenance.set(name, indexPattern);
        }
      }
    }
  });
};

/**
 * Merges every plan's rows by `entity.id` in plan order: attributes from the row with the newest
 * `last_seen`, metrics / `entity.id` / identity first non-null in plan order (for `count` and
 * `count_distinct`, first non-zero, else 0), `last_seen` newest; a null never replaces a value.
 * Provenance maps each attribute and metric column to the index pattern of the plan whose row
 * supplied the value; `entity.id`, identity fields and `last_seen` have none.
 */
export const mergeRows = (results: PlanResult[], columns: OutputColumn[]): MergeResult => {
  const orderedPlans = [...results].sort((a, b) => a.plan.index - b.plan.index);
  const entities = new Map<string, EntityState>();
  let droppedRows = 0;

  orderedPlans.forEach(({ plan, rows }) => {
    rows.forEach((row) => {
      const entityId = row[ENTITY_ID_COLUMN];
      if (typeof entityId !== 'string') {
        droppedRows += 1;
        return;
      }
      const state: EntityState = entities.get(entityId) ?? {
        row: new Map(),
        provenance: new Map(),
        lastSeen: null,
        attributeSeen: new Map(),
      };
      entities.set(entityId, state);

      mergeInto(state, row, columns, plan.indexPattern);
    });
  });

  return {
    rows: [...entities.values()].map(({ row }) => Object.fromEntries(row)),
    provenance: Object.fromEntries(
      [...entities].map(([entityId, state]) => [entityId, Object.fromEntries(state.provenance)])
    ),
    droppedRows,
  };
};
