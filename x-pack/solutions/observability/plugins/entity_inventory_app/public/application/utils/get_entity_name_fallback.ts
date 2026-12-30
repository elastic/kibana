/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLValue, InventoryRow } from '@kbn/entity-inventory-plugin/common';
import { formatCellValue } from './format_cell_value';

/**
 * The value that names an entity whose name column is empty: the first identity field, in the
 * identity's ranking order, whose cell would render a value; `null` when none would.
 */
export const getEntityNameFallback = (
  row: InventoryRow,
  identityFields: readonly string[]
): ESQLValue => {
  const field = identityFields.find((name) => formatCellValue(row[name]) !== null);
  return field === undefined ? null : row[field];
};
