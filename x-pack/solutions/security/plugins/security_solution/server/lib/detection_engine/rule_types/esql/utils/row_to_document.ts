/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlResultCell, EsqlResultRow, EsqlResultColumn } from '../esql_request';

/** An ES|QL result row keyed by column name, without the null cells. */
export type EsqlResultDocument = Record<string, NonNullable<EsqlResultCell>>;

/**
 * transform ES|QL result row to JSON object
 * @param columns
 * @param row
 * @returns the row keyed by column name, null cells left out
 */
export const rowToDocument = (
  columns: EsqlResultColumn[],
  row: EsqlResultRow
): EsqlResultDocument => {
  return columns.reduce<EsqlResultDocument>((acc, column, i) => {
    const cell = row[i];
    // skips nulls, as ES|QL return null for each existing mapping field
    if (cell !== null) {
      acc[column.name] = cell;
    }
    return acc;
  }, {});
};
