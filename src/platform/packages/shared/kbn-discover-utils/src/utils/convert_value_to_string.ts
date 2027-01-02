/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewField } from '@kbn/data-views-plugin/public';
import type { DataSource } from '@kbn/data-source';
import { cellHasFormulas, createEscapeValue } from '@kbn/data-plugin/common';
import { isMissingValue, NULL_PLACEHOLDER } from '@kbn/field-formats-common';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DataTableRecord } from '../../types';
import { formatFieldValueText } from './format_value';

interface ConvertedResult {
  formattedString: string;
  withFormula: boolean;
}

export interface CopyValueOptions {
  compatibleWithCSV?: boolean; // values as one-liner + escaping formulas + adding wrapping quotes
  compatibleWithMarkdown?: boolean; // values as one-liner
}

const separator = ',';

export const serializeCell = <T>(
  values: readonly T[],
  formatPart: (value: T, escapeText: (text: string) => string) => string,
  options?: CopyValueOptions
): ConvertedResult => {
  let withFormula = false;
  const escapeText = (text: string): string => {
    withFormula = withFormula || cellHasFormulas(text);
    return options?.compatibleWithCSV ? escapeFormattedValue(text) : text;
  };

  const formattedString = values
    .map((value) => formatPart(value, escapeText))
    .join(`${separator} `);

  return {
    formattedString,
    withFormula: options?.compatibleWithMarkdown ? false : withFormula,
  };
};

/**
 * The whole document, as shown by copying the summary (_source) column.
 */
export const convertSourceToString = ({
  dataTableRecord,
  options,
}: {
  dataTableRecord: DataTableRecord;
  options?: CopyValueOptions;
}): ConvertedResult => ({
  formattedString: stringify(
    dataTableRecord.flattened,
    (options?.compatibleWithMarkdown || options?.compatibleWithCSV) ?? false
  ),
  withFormula: false,
});

export const convertValueToString = ({
  dataSource,
  dataViewField,
  flattenedValue,
  dataTableRecord,
  fieldFormats,
  options,
}: {
  dataSource: DataSource;
  dataViewField?: DataViewField;
  flattenedValue: unknown;
  dataTableRecord: DataTableRecord;
  fieldFormats: FieldFormatsStart;
  options?: CopyValueOptions;
}): ConvertedResult => {
  const disableMultiline = (options?.compatibleWithMarkdown || options?.compatibleWithCSV) ?? false;

  if (dataViewField?.type === '_source') {
    return convertSourceToString({ dataTableRecord, options });
  }

  const valuesArray = Array.isArray(flattenedValue) ? flattenedValue : [flattenedValue];

  return serializeCell(
    valuesArray,
    (subValue, escapeText) => {
      // Copy and CSV should carry what the grid shows, and the grid renders missing values as
      // a dash. Returned before escaping: NULL_PLACEHOLDER is our own constant rather than document
      // content, so the CSV formula guard would only turn a leading "-" into "'-" for nothing.
      if (isMissingValue(subValue)) {
        return NULL_PLACEHOLDER;
      }

      const formattedValue = formatFieldValueText({
        value: subValue,
        fieldFormats,
        dataSource,
        field: dataViewField,
        options: { skipFormattingInStringifiedJSON: disableMultiline },
      });

      if (typeof formattedValue === 'string') {
        return escapeText(formattedValue);
      }

      return stringify(formattedValue, disableMultiline) || '';
    },
    options
  );
};

const stringify = (val: object | string, disableMultiline: boolean) => {
  // it can wrap "strings" with quotes
  return disableMultiline ? JSON.stringify(val) : JSON.stringify(val, null, 2);
};

const escapeValueFn = createEscapeValue({
  separator,
  quoteValues: true,
  escapeFormulaValues: true,
});

const escapeFormattedValue = (formattedValue: string): string => {
  return escapeValueFn(formattedValue);
};
