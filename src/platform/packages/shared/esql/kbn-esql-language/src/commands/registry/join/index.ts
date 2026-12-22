/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import type { ICommandMethods } from '../registry';
import { autocomplete } from './autocomplete';
import { validate } from './validate';
import type { ICommandContext } from '../types';
import { columnsAfter } from './columns_after';

const joinCommandMethods: ICommandMethods<ICommandContext> = {
  validate,
  autocomplete,
  columnsAfter,
};

export const joinCommand = {
  name: 'join',
  methods: joinCommandMethods,
  metadata: {
    types: [
      {
        name: 'lookup',
        description: i18n.translate('esqlLanguage.esql.definitions.joinLookupDoc', {
          defaultMessage: 'Join with a "lookup" mode index',
        }),
      },
      {
        name: 'left outer',
        description: i18n.translate('esqlLanguage.esql.definitions.joinLeftOuterDoc', {
          defaultMessage: 'Join matching rows and keep unmatched rows from the left side.',
        }),
      },
      {
        name: 'inner',
        description: i18n.translate('esqlLanguage.esql.definitions.joinInnerDoc', {
          defaultMessage: 'Return rows with a match on both sides of the join.',
        }),
      },
    ],
    description: i18n.translate('esqlLanguage.esql.definitions.joinDoc', {
      defaultMessage: 'Join table with another table.',
    }),
    declaration: `LOOKUP JOIN <lookup_index> ON <condition>
LEFT OUTER JOIN <source or subquery> ON <field> [, <field> ...]
INNER JOIN <source or subquery> ON <field> [, <field> ...]`,
    examples: [
      '… | LOOKUP JOIN lookup_index ON join_field',
      '… | LEFT OUTER JOIN (FROM departments | KEEP dept_id, dept_name) ON dept_id',
      '… | INNER JOIN languages ON language_code',
    ],
  },
};
