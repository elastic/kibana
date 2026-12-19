/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataSource, EsqlSource } from '@kbn/data-source';
import { DataViewField } from '@kbn/data-views-plugin/common';
import { convertDatatableColumnToDataViewFieldSpec } from '@kbn/data-view-utils';
import type { DatatableColumnType } from '@kbn/expressions-plugin/common';

const esqlFields = new WeakMap<EsqlSource, Map<string, DataViewField>>();

/** The field of a column: the data view's own for a data view source, built from the column for an ES|QL source. */
export const getDataViewFieldFromDataSource = (
  dataSource: DataSource,
  fieldName: string
): DataViewField | undefined => {
  if (dataSource.kind !== 'esql') {
    return dataSource.getDataView().fields.getByName(fieldName);
  }

  const column = dataSource.getColumn(fieldName);
  if (!column) {
    return undefined;
  }

  const fields = esqlFields.get(dataSource) ?? new Map<string, DataViewField>();
  esqlFields.set(dataSource, fields);

  const cachedField = fields.get(fieldName);
  if (cachedField) {
    return cachedField;
  }

  const field = new DataViewField(
    convertDatatableColumnToDataViewFieldSpec({
      name: fieldName,
      id: fieldName,
      meta: { type: column.type as DatatableColumnType, esType: column.esType },
      isComputedColumn: column.source === 'esql-result',
    })
  );
  fields.set(fieldName, field);
  return field;
};
