/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';

interface IntoOption {
  name: string;
  valueType: 'keyword' | 'boolean';
  /** The accepted values of a `keyword` option. */
  values: readonly string[];
  description: string;
}

/** The `WITH` options of INTO: the source of both its validation and its autocomplete. */
export const INTO_OPTIONS: readonly IntoOption[] = [
  {
    name: 'collisions',
    valueType: 'keyword',
    values: ['abort', 'replace', 'keep'],
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.collisionsDescription', {
      defaultMessage: 'What happens when the document ID already exists',
    }),
  },
  {
    name: 'refresh',
    valueType: 'boolean',
    values: [],
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.refreshDescription', {
      defaultMessage: 'Refresh the destination after the last bulk operation',
    }),
  },
  {
    name: 'keep_going',
    valueType: 'boolean',
    values: [],
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.keepGoingDescription', {
      defaultMessage: 'Continue if a row cannot be written',
    }),
  },
];

/**
 * The options in the format that `validateMap` reads. The translated descriptions are left out:
 * `validateMap` does not use them, and a single quote in one would break the format.
 */
export const INTO_MAP_DEFINITION = INTO_OPTIONS.map(
  ({ name, valueType, values }) =>
    `{name='${name}', ${values.length > 0 ? `values=[${values.join(', ')}], ` : ''}type=[${valueType}]}`
).join('');
