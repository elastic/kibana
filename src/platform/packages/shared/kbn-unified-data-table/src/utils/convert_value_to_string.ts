/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import { NULL_PLACEHOLDER } from '@kbn/field-formats-common';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DataTableRecord, ShouldShowFieldInTableHandler } from '@kbn/discover-utils/types';
import type { CopyValueOptions } from '@kbn/discover-utils';
import {
  convertSourceToString,
  convertValueToString as commonConvertValueToString,
  getDataViewFieldFromDataSource,
  serializeCell,
} from '@kbn/discover-utils';
import type { DataSource } from '@kbn/data-source';
import type { CopyValueConverters, DocumentsDisplayMode } from '../types';
import { SOURCE_COLUMN } from './columns';
import { sourceDocumentToJsonString } from './build_document_tree';

interface ConvertedResult {
  formattedString: string;
  withFormula: boolean;
}

export const convertValueToString = ({
  rowIndex,
  rows,
  columnId,
  dataView,
  fieldFormats,
  dataSource,
  options,
  documentsDisplayMode,
  shouldShowFieldHandler,
  selectedColumns,
  copyValueConverters,
}: {
  rowIndex: number;
  rows: DataTableRecord[];
  columnId: string;
  dataView: DataView;
  fieldFormats: FieldFormatsStart;
  dataSource: DataSource | undefined;
  options?: CopyValueOptions;
  documentsDisplayMode?: DocumentsDisplayMode;
  shouldShowFieldHandler?: ShouldShowFieldInTableHandler;
  selectedColumns?: string[];
  copyValueConverters?: CopyValueConverters;
}): ConvertedResult => {
  const row = rows[rowIndex];
  if (!row) {
    return {
      formattedString: '',
      withFormula: false,
    };
  }

  if (documentsDisplayMode === 'json' && columnId === SOURCE_COLUMN && shouldShowFieldHandler) {
    const multiline = !(options?.compatibleWithCSV || options?.compatibleWithMarkdown);
    return {
      formattedString: sourceDocumentToJsonString(
        { row, dataView, shouldShowFieldHandler, selectedColumns },
        { multiline }
      ),
      withFormula: false,
    };
  }

  const copyValueConverter =
    copyValueConverters && Object.hasOwn(copyValueConverters, columnId)
      ? copyValueConverters[columnId]
      : undefined;
  if (copyValueConverter) {
    const convertedValue = copyValueConverter({
      row,
      columnId,
      dataView,
      fieldFormats,
      dataSource,
    });
    const values: ReadonlyArray<string | null | undefined> =
      typeof convertedValue === 'string' || convertedValue == null
        ? [convertedValue]
        : convertedValue;
    return serializeCell(
      values,
      (item, escapeText) => (item == null ? NULL_PLACEHOLDER : escapeText(item)),
      options
    );
  }

  const value = row.flattened?.[columnId];
  const field = getDataViewFieldFromDataSource({ dataView, dataSource, fieldName: columnId });

  // The summary column represents the whole document, also when the data view, e.g. a temporary
  // or ES|QL one, has no _source field.
  if (columnId === SOURCE_COLUMN && !field) {
    return convertSourceToString({ dataTableRecord: row, options });
  }

  return commonConvertValueToString({
    dataView,
    dataViewField: field,
    flattenedValue: value,
    dataTableRecord: row,
    fieldFormats,
    options,
  });
};

export const convertNameToString = (name: string): ConvertedResult =>
  serializeCell([name], (value, escapeText) => escapeText(value), { compatibleWithCSV: true });
