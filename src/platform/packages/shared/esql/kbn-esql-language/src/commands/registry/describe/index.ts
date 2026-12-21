/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { Commands } from '../../definitions/keywords';
import { newLineAndPipeCompleteItems } from '../complete_items';
import type { ICommand } from '../registry';

/** The columns of the rows `DESCRIBE` returns, one row per column of the query it describes. */
export const DESCRIBE_COLUMNS = {
  name: 'name',
  type: 'type',
  role: 'role',
  field: 'field',
  origin: 'origin',
  metricType: 'metric_type',
  unit: 'unit',
  interval: 'interval',
  timeZone: 'time_zone',
  description: 'description',
  originalTypes: 'original_types',
  suggestedCast: 'suggested_cast',
} as const;

const columnNames = Object.values(DESCRIBE_COLUMNS);

export const describeCommand: ICommand = {
  name: Commands.DESCRIBE,
  methods: {
    autocomplete: () => Promise.resolve(newLineAndPipeCompleteItems),
    columnsAfter: () => columnNames.map((name) => ({ name, type: 'keyword', userDefined: false })),
    summary: () => ({ newColumns: new Set(columnNames) }),
  },
  metadata: {
    description: i18n.translate('esqlLanguage.commands.describe.commandDescription', {
      defaultMessage: 'Returns one row per input column with its type, origin, and other metadata.',
    }),
    declaration: 'DESCRIBE',
    examples: ['FROM logs | DESCRIBE | KEEP name, type'],
    preview: true,
  },
};
