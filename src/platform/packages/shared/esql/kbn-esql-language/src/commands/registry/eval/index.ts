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
import { validateCommandArguments } from '../../definitions/utils/validation';
import { columnsAfter } from './columns_after';
import { summary } from './summary';
import type { ICommandContext } from '../types';
import { Commands } from '../../definitions/keywords';

const evalCommandMethods: ICommandMethods<ICommandContext> = {
  autocomplete,
  validate: validateCommandArguments,
  columnsAfter,
  summary,
};

export const evalCommand = {
  name: Commands.EVAL,
  methods: evalCommandMethods,
  metadata: {
    docPreserving: true,
    supportsDocumentRecount: true,
    description: i18n.translate('esqlLanguage.esql.definitions.evalDoc', {
      defaultMessage:
        'Calculates an expression and puts the resulting value into a search results field.',
    }),
    declaration: 'EVAL [column1 =] value1[, ..., [columnN =] valueN]',
    examples: [
      '… | EVAL b * c',
      '… | EVAL a = b * c',
      '… | EVAL then = NOW() + 1 year + 2 weeks',
      '… | EVAL a = b * c, d = e * f',
    ],
  },
};
