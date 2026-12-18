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
import { validateCommandArguments } from '../../definitions/utils/validation';
import { summary } from './summary';
import type { ICommandContext } from '../types';
import { Commands } from '../../definitions/keywords';

const renameCommandMethods: ICommandMethods<ICommandContext> = {
  autocomplete,
  columnsAfter,
  validate: validateCommandArguments,
  summary,
};

export const renameCommand = {
  name: Commands.RENAME,
  methods: renameCommandMethods,
  metadata: {
    docPreserving: true,
    supportsDocumentRecount: true,
    description: i18n.translate('esqlLanguage.esql.definitions.renameDoc', {
      defaultMessage: 'Renames an old column to a new one',
    }),
    declaration: 'RENAME old_name1 AS new_name1[, ..., old_nameN AS new_nameN]',
    examples: ['… | RENAME old AS new', '… | RENAME old AS new, a AS b'],
  },
};
