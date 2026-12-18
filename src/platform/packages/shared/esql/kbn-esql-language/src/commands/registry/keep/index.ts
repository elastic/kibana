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
import { columnsAfter } from './columns_after';
import type { ICommandContext } from '../types';
import { validateCommandArguments } from '../../definitions/utils/validation';
import { Commands } from '../../definitions/keywords';

const keepCommandMethods: ICommandMethods<ICommandContext> = {
  autocomplete,
  columnsAfter,
  validate: validateCommandArguments,
};

export const keepCommand = {
  name: Commands.KEEP,
  methods: keepCommandMethods,
  metadata: {
    docPreserving: true,
    supportsDocumentRecount: true,
    description: i18n.translate('esqlLanguage.esql.definitions.keepDoc', {
      defaultMessage:
        'Rearranges fields in the Results table by applying the keep clauses in fields',
    }),
    declaration: 'KEEP column1[, ..., columnN]',
    examples: ['… | KEEP a', '… | KEEP a, b'],
  },
};
