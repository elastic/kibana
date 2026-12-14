/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import { cellHasFormulas, createEscapeValue } from '@kbn/data-plugin/common';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DataTableRecord, ShouldShowFieldInTableHandler } from '@kbn/discover-utils/types';
import {
  convertSourceToString,
  convertValueToString as commonConvertValueToString,
} from '@kbn/discover-utils';
import type { DataSource } from '@kbn/data-source';
import { getDataViewFieldFromDataSource } from '@kbn/discover-utils';
import type { CustomCellValueConverter, DocumentsDisplayMode } from '../types';
import { SOURCE_COLUMN } from './columns';
import { sourceDocumentToJsonString } from './build_document_tree';

interface ConvertedResult {
  formattedString: string;
  withFormula: boolean;
}

const separator = ',';
const NULL_PLACEHOLDER = '-';

const formatCustomConvertedValue = (
  value: string | readonly string[] | null | undefined,
  options?: {
    compatibleWithCSV?: boolean;
    compatibleWithMarkdown?: boolean;
  }
): ConvertedResult => {
  if (value == null || value === '') {
    return { formattedString: NULL_PLACEHOLDER, withFormula: false };
  }

  const valuesArray: readonly string[] = typeof value === 'string' ? [value] : value;
  const nonEmptyValues = valuesArray.filter((item) => item !== '');
  if (nonEmptyValues.length === 0) {
    return { formattedString: NULL_PLACEHOLDER, withFormula: false };
  }

  const enableEscapingForValue = options?.compatibleWithCSV ?? false;
  let withFormula = false;

  const formattedString = nonEmptyValues
    .map((item) => {
      withFormula = withFormula || cellHasFormulas(item);
      return enableEscapingForValue ? escapeFormattedValue(item) : item;
    })
    .join(`${separator} `);

  return {
    formattedString,
    withFormula: options?.compatibleWithMarkdown ? false : withFormula,
  };
};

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
  externalCustomValueConverters,
}: {
  rowIndex: number;
  rows: DataTableRecord[];
  columnId: string;
  dataView: DataView;
  fieldFormats: FieldFormatsStart;
  dataSource: DataSource | undefined;
  options?: {
    compatibleWithCSV?: boolean; // values as one-liner + escaping formulas + adding wrapping quotes
    compatibleWithMarkdown?: boolean; // values as one-liner
  };
  documentsDisplayMode?: DocumentsDisplayMode;
  shouldShowFieldHandler?: ShouldShowFieldInTableHandler;
  selectedColumns?: string[];
  externalCustomValueConverters?: CustomCellValueConverter;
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

  const customValueConverter =
    externalCustomValueConverters && Object.hasOwn(externalCustomValueConverters, columnId)
      ? externalCustomValueConverters[columnId]
      : undefined;
  if (customValueConverter) {
    return formatCustomConvertedValue(
      customValueConverter({
        row,
        columnId,
        dataView,
        fieldFormats,
        dataSource,
      }),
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

export const convertNameToString = (name: string): ConvertedResult => {
  return {
    formattedString: escapeFormattedValue(name),
    withFormula: cellHasFormulas(name),
  };
};

const escapeValueFn = createEscapeValue({
  separator,
  quoteValues: true,
  escapeFormulaValues: true,
});

const escapeFormattedValue = (formattedValue: string): string => {
  return escapeValueFn(formattedValue);
};
