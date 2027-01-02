/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const DATE_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'date_nanos', 'datetime']);

interface EsqlColumnInfo {
  readonly name: string;
  readonly type: string;
}

export interface EsqlTimeColumns {
  /** Date columns of the query that are also date fields of the source, so can be the time field. */
  readonly timeFields: string[];
  /** Date fields of the query's source. */
  readonly sourceDateFields: string[];
  /** Date columns of the query that are not source date fields, e.g. `t` in `BY t = BUCKET(@timestamp, 1 hour)`. */
  readonly renamedTimeColumns: string[];
}

const getDateColumnNames = (columns: readonly EsqlColumnInfo[]): string[] =>
  columns
    .filter(({ type }) => DATE_FIELD_TYPES.has(type))
    .map(({ name }) => name)
    .sort();

/**
 * Splits the query's date columns into those that can be the job's time field and those that cannot.
 * Elasticsearch filters the source on the job's time field and reads the output column of the same
 * name, so the time field must be a date column that keeps the name of a source date field.
 */
export const getEsqlTimeColumns = (
  outputColumns: readonly EsqlColumnInfo[],
  sourceColumns: readonly EsqlColumnInfo[]
): EsqlTimeColumns => {
  const sourceDateFields = getDateColumnNames(sourceColumns);
  const sourceDateFieldSet = new Set(sourceDateFields);
  const outputDateColumns = getDateColumnNames(outputColumns);
  return {
    timeFields: outputDateColumns.filter((name) => sourceDateFieldSet.has(name)),
    sourceDateFields,
    renamedTimeColumns: outputDateColumns.filter((name) => !sourceDateFieldSet.has(name)),
  };
};
