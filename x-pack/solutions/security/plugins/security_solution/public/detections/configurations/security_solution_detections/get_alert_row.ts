/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Alert } from '@kbn/alerting-types';
import type { EcsSecurityExtension as Ecs } from '@kbn/securitysolution-ecs';
import type { TimelineNonEcsData } from '@kbn/securitysolution-timeline-common';
import { expandDottedObject } from '../../../../common/utils/expand_dotted';
import { getNestedFieldValues } from '../../../common/utils/get_nested_field_values';

export interface AlertRow {
  readonly data: TimelineNonEcsData[];
  readonly ecs: Ecs;
}

interface CachedAlertRow extends AlertRow {
  readonly dataByColumn: Map<string, TimelineNonEcsData[]>;
}

// Every cell of a row receives the same alert object and nothing mutates it, so the row is converted once.
const alertRows = new WeakMap<Alert, CachedAlertRow>();

const toCellValues = (values: readonly unknown[]): string[] =>
  values.map((value) =>
    typeof value === 'object' && value !== null ? JSON.stringify(value) : (value as string)
  );

const getCachedAlertRow = (alert: Alert): CachedAlertRow => {
  const cached = alertRows.get(alert);
  if (cached) {
    return cached;
  }
  const row: CachedAlertRow = {
    data: Object.entries(alert).map(([field, value]) => ({
      field,
      value: toCellValues(Array.isArray(value) ? value : [value]),
    })),
    ecs: expandDottedObject(alert) as Ecs,
    dataByColumn: new Map(),
  };
  alertRows.set(alert, row);
  return row;
};

/**
 * Returns the cell data and ECS object of an alert, adding the values of a `nested` field leaf column.
 * The result is shared by every cell of the row, so it must not be mutated.
 */
export const getAlertRow = (alert: Alert, columnId: string): AlertRow => {
  const { data, ecs, dataByColumn } = getCachedAlertRow(alert);
  if (Object.hasOwn(alert, columnId)) {
    return { data, ecs };
  }

  const cachedColumnData = dataByColumn.get(columnId);
  if (cachedColumnData) {
    return { data: cachedColumnData, ecs };
  }
  const nestedValues = getNestedFieldValues(alert, columnId);
  const columnData = nestedValues
    ? [...data, { field: columnId, value: toCellValues(nestedValues) }]
    : data;
  dataByColumn.set(columnId, columnData);
  return { data: columnData, ecs };
};
