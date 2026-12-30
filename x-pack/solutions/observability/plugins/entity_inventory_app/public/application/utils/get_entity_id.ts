/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InventoryRow, InventoryTypeColumn } from '@kbn/entity-inventory-plugin/common';
import { getFirstScalar } from './get_first_scalar';

/** The name of the column of kind `id`, or `undefined` when `columns` has none. */
export const getEntityIdField = (columns: readonly InventoryTypeColumn[]): string | undefined =>
  columns.find(({ kind }) => kind === 'id')?.name;

/** The first value of the row's `idField` as a string, or `undefined` when it is null or missing. */
export const getEntityId = (row: InventoryRow, idField: string): string | undefined => {
  const id = getFirstScalar(row[idField]);
  return id === null ? undefined : String(id);
};
