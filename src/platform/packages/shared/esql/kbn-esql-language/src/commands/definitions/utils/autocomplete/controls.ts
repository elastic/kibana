/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLControlVariable, ControlTriggerSource } from '@kbn/esql-types';
import { ESQLVariableType } from '@kbn/esql-types';
import { i18n } from '@kbn/i18n';
import { type ISuggestionItem, SuggestionCategory } from '../../../registry/types';
import { buildConstantsDefinitions } from '../../../registry/complete_items';

export function getControlSuggestion(
  type: ESQLVariableType,
  triggerSource: ControlTriggerSource,
  variables?: string[],
  suggestCreation = true
): ISuggestionItem[] {
  return [
    ...(suggestCreation
      ? [
          {
            label: i18n.translate('esqlLanguage.esql.autocomplete.createControlLabel', {
              defaultMessage: 'Create control',
            }),
            text: '',
            kind: 'Issue',
            detail: i18n.translate('esqlLanguage.esql.autocomplete.createControlDetailLabel', {
              defaultMessage: 'Click to create',
            }),
            category: SuggestionCategory.CUSTOM_ACTION,
            command: {
              id: `esql.control.${type}.create`,
              title: i18n.translate('esqlLanguage.esql.autocomplete.createControlDetailLabel', {
                defaultMessage: 'Click to create',
              }),
              arguments: [{ triggerSource }],
            },
          } as ISuggestionItem,
        ]
      : []),
    ...(variables?.length
      ? buildConstantsDefinitions(
          variables,
          i18n.translate('esqlLanguage.esql.autocomplete.namedParamDefinition', {
            defaultMessage: 'Named parameter',
          }),
          undefined,
          undefined,
          SuggestionCategory.USER_DEFINED_COLUMN
        )
      : []),
  ];
}

export const getVariablePrefix = (variableType: ESQLVariableType) =>
  variableType === ESQLVariableType.FIELDS || variableType === ESQLVariableType.FUNCTIONS
    ? '??'
    : '?';

export function getControlSuggestionIfSupported(
  supportsControls: boolean,
  type: ESQLVariableType,
  triggerSource: ControlTriggerSource,
  variables?: ESQLControlVariable[],
  shouldBePrefixed = true
) {
  const prefix = shouldBePrefixed ? getVariablePrefix(type) : '';
  const filteredVariables = variables?.filter((variable) => variable.type === type) ?? [];

  const controlSuggestion = getControlSuggestion(
    type,
    triggerSource,
    filteredVariables?.map((v) => `${prefix}${v.key}`),
    supportsControls
  );

  return controlSuggestion;
}
