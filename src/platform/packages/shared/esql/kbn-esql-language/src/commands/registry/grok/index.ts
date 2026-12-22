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
import { validate } from './validate';
import { createSummaryFromColumnsAfter } from '../summary_from_columns_after';
import type { ICommandContext } from '../types';
import { Commands } from '../../definitions/keywords';

const grokCommandMethods: ICommandMethods<ICommandContext> = {
  validate,
  autocomplete,
  columnsAfter,
  summary: createSummaryFromColumnsAfter(columnsAfter),
};

export const grokCommand = {
  name: Commands.GROK,
  methods: grokCommandMethods,
  metadata: {
    docPreserving: true,
    description: i18n.translate('esqlLanguage.esql.definitions.grokDoc', {
      defaultMessage:
        'Extracts multiple string values from a single string input, based on a pattern',
    }),
    declaration: 'GROK input "pattern"',
    examples: ['… | GROK a "%{IP:b} %{NUMBER:c}"'],
  },
};
