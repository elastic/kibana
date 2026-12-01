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
import { Commands } from '../../definitions/keywords';
import { autocomplete } from './autocomplete';
import { columnsAfter } from './columns_after';
import { validate } from './validate';

export const intoCommand: ICommand = {
  name: Commands.INTO,
  methods: { autocomplete, validate, columnsAfter },
  metadata: {
    description: i18n.translate('esqlLanguage.commands.into.commandDescription', {
      defaultMessage: 'Writes the query results into an index, an alias, or a data stream.',
    }),
    declaration: 'INTO destination [WITH { "option": value [, ...] }]',
    examples: [
      'FROM logs-* | STATS last_seen = MAX(@timestamp) BY ip = destination.ip | EVAL _id = HASH(ip) | INTO ip-activity',
      'FROM logs-* | EVAL _id = HASH(ip) | INTO ip-activity WITH { "collisions": "replace", "refresh": false }',
    ],
    preview: true,
    // hidden: true,
  },
};
