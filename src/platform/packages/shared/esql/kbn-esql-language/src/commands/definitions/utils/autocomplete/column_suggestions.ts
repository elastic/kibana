/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { ESQLVariableType } from '@kbn/esql-types';
import { i18n } from '@kbn/i18n';
import {
  type GetColumnsByTypeFn,
  type ISuggestionItem,
  SuggestionCategory,
} from '../../../registry/types';
import type { SupportedDataType } from '../../types';
import { escapeEsqlColumnName } from '../columns';

const shouldBeQuotedText = (text: string, { dashSupported }: { dashSupported?: boolean } = {}) => {
  return dashSupported ? /[^a-zA-Z\d_\.@-]/.test(text) : /[^a-zA-Z\d_\.@]/.test(text);
};

export const getSafeInsertText = (
  text: string,
  options: { dashSupported?: boolean; asExpression?: boolean } = {}
) => {
  if (options.dashSupported && shouldBeQuotedText(text, { dashSupported: true })) {
    return `\`${text.replace(/`/g, '``')}\``;
  }

  if (options.dashSupported) {
    return text;
  }

  return escapeEsqlColumnName(text, { asExpression: options.asExpression });
};

export const buildUserDefinedColumnsDefinitions = (
  userDefinedColumns: string[]
): ISuggestionItem[] =>
  userDefinedColumns.map((label) => ({
    label,
    text: getSafeInsertText(label),
    kind: 'Variable',
    detail: i18n.translate('esqlLanguage.esql.autocomplete.variableDefinition', {
      defaultMessage: `Column specified by the user within the ES|QL query`,
    }),
    category: SuggestionCategory.USER_DEFINED_COLUMN,
  }));

interface FieldSuggestionsOptions {
  ignoreColumns?: string[];
  values?: boolean;
  addSpaceAfterField?: boolean;
  openSuggestions?: boolean;
  addComma?: boolean;
  canBeMultiValue?: boolean;
}

export async function getFieldsSuggestions(
  types: (SupportedDataType | 'unknown' | 'any')[],
  getFieldsByType: GetColumnsByTypeFn,
  options: FieldSuggestionsOptions = {}
): Promise<ISuggestionItem[]> {
  const {
    ignoreColumns = [],
    values = false,
    addSpaceAfterField = false,
    openSuggestions = false,
    addComma = false,
    canBeMultiValue = false,
  } = options;

  const variableType = (() => {
    if (canBeMultiValue) return ESQLVariableType.MULTI_VALUES;
    if (values) return ESQLVariableType.VALUES;
    return ESQLVariableType.FIELDS;
  })();

  return (await getFieldsByType(types, ignoreColumns, {
    advanceCursor: addSpaceAfterField,
    openSuggestions,
    addComma,
    variableType,
  })) as ISuggestionItem[];
}
