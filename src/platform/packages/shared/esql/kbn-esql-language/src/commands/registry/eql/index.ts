/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import type { ICommand } from '../registry';
import { autocomplete } from './autocomplete';
import { columnsAfter } from './columns_after';
import { summary } from './summary';
import { validate } from './validate';

export const eqlCommand: ICommand = {
  name: 'eql',
  methods: { autocomplete, validate, columnsAfter, summary },
  metadata: {
    type: 'source',
    subquerySource: true,
    description: i18n.translate('esqlLanguage.commands.eql.commandDescription', {
      defaultMessage:
        'Runs an EQL query against indices, data streams or aliases and returns its matches as a table.',
    }),
    declaration:
      'EQL index_pattern [, index_pattern]* "eql_query" [METADATA fields] [WITH { "option": value [, ...] }]',
    examples: [
      'EQL logs-endpoint "process where process.name == \\"cmd.exe\\"" WITH { "size": 100 }',
      'EQL logs-endpoint """sequence by process.pid [process where true] [network where true]""" | KEEP _sequence, _sequence_stage, process.name',
    ],
    preview: true,
    hidden: true,
  },
};
