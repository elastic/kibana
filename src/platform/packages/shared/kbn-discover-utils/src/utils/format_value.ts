/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { FieldFormat } from '@kbn/field-formats-plugin/common';
import {
  FIELD_FORMAT_IDS,
  type TextContextTypeOptions,
} from '@kbn/field-formats-plugin/common/types';
import { KBN_FIELD_TYPES } from '@kbn/field-types';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/public';
import type { DataSource } from '@kbn/data-source';

/** Where the formatter of a field comes from: a data source or a data view, never both. */
export type FormatterOrigin =
  | { dataSource: DataSource; dataView?: never }
  | { dataView?: DataView; dataSource?: never };

export type FieldFormatterParams = {
  fieldFormats: FieldFormatsStart;
  field?: DataViewField;
} & FormatterOrigin;

/** Base parameters for field value formatting functions */
export type FormatFieldValueBaseParams = FieldFormatterParams & { value: unknown };

export type FormatFieldValueTextParams = FormatFieldValueBaseParams & {
  options?: TextContextTypeOptions;
};

/**
 * Returns the formatter of the given field, from the data source or the data view,
 * or the default string formatter if there is no field or neither of them.
 */
export const getFieldFormatter = ({
  fieldFormats,
  field,
  dataSource,
  dataView,
}: FieldFormatterParams): FieldFormat => {
  if (field && dataSource) {
    return dataSource.getFormatter(field, fieldFormats);
  }

  return !dataView || !field
    ? fieldFormats.getDefaultInstance(KBN_FIELD_TYPES.STRING)
    : dataView.getFormatterForField(field);
};

const CASE_TRANSFORMS = ['lower', 'upper', 'title'];

// Cutting a value before formatting is only safe for formatters that leave its text as it is. The URL, Color and
// Static Lookup formatters, the Short Dots, Base64 and URL Param Decode transforms of the String formatter, and
// formatters registered by other plugins need the whole value to render correctly, so they are given the full value.
export const canTruncateValue = (formatter: FieldFormat): boolean => {
  // tests often mock formatters as plain objects without a type
  const formatterId = formatter.type?.id;

  if (formatterId === FIELD_FORMAT_IDS.TRUNCATE) {
    return true;
  }

  if (formatterId === FIELD_FORMAT_IDS.STRING) {
    const transform = formatter.param('transform');
    return !transform || CASE_TRANSFORMS.includes(transform);
  }

  return false;
};

/**
 * Returns whether a value of the given field can be truncated before formatting without changing its formatted output.
 */
export const canTruncateFieldValue = (params: FieldFormatterParams): boolean =>
  canTruncateValue(getFieldFormatter(params));

/**
 * Text equivalent of formatFieldValueReact. Returns a plain text string without HTML tags.
 * Use this when you need string values for further processing (e.g., in LogDocumentOverview).
 *
 * Note: Unlike formatFieldValueReact, this does not accept `hit` because text formatters
 * do not apply highlighting (highlighting requires HTML/React markup).
 *
 * @returns A plain text string
 */
export const formatFieldValueText = ({
  value,
  options,
  ...formatterParams
}: FormatFieldValueTextParams): string => {
  return getFieldFormatter(formatterParams).convertToText(value, options);
};
