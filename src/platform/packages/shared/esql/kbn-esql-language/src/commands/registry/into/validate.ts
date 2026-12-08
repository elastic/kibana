/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import { isMap } from '@elastic/esql';
import type {
  ESQLAst,
  ESQLAstAllCommands,
  ESQLAstIntoCommand,
  ESQLSource,
} from '@elastic/esql/types';
import type { ESQLMessage } from '../../definitions/types';
import { errors } from '../../definitions/utils/errors';
import { validateMap } from '../../definitions/utils/validation/map';
import type { ICommandCallbacks, ICommandContext } from '../types';
import { INTO_MAP_DEFINITION } from './options';

const ID_COLUMN = '_id';
// `null` is an all-null `_id` column, which leaves every id to the destination.
const ID_TYPES = ['keyword', 'text', 'null', 'unknown'];

// The first rule that matches reports the destination.
const DESTINATION_RULES: Array<{
  matches: (destination: ESQLSource) => boolean;
  getMessage: (name: string) => string;
}> = [
  {
    matches: ({ prefix }) => Boolean(prefix),
    getMessage: (name) =>
      i18n.translate('esqlLanguage.commands.into.validation.remoteDestination', {
        defaultMessage: 'INTO does not support a remote destination ["{name}"]',
        values: { name },
      }),
  },
  {
    matches: ({ selector }) => Boolean(selector),
    getMessage: (name) =>
      i18n.translate('esqlLanguage.commands.into.validation.selectorDestination', {
        defaultMessage: 'INTO does not support a selector in the destination ["{name}"]',
        values: { name },
      }),
  },
  {
    matches: ({ name }) => name.includes('*') || name.includes(','),
    getMessage: (name) =>
      i18n.translate('esqlLanguage.commands.into.validation.multipleDestinations', {
        defaultMessage:
          'INTO needs a single index, alias or data stream, not a wildcard or a list ["{name}"]',
        values: { name },
      }),
  },
];

export const validate = (
  command: ESQLAstAllCommands,
  ast: ESQLAst,
  context?: ICommandContext,
  _callbacks?: ICommandCallbacks
): ESQLMessage[] => {
  const { destination, namedParameters } = command as ESQLAstIntoCommand;
  const messages: ESQLMessage[] = [];

  if (ast.some(({ location }) => location.min > command.location.max)) {
    messages.push(
      errors.unexpected(
        command.location,
        i18n.translate('esqlLanguage.commands.into.validation.lastCommand', {
          defaultMessage: 'INTO must be the last command of the query.',
        })
      )
    );
  }

  const idColumn = context?.columns.get(ID_COLUMN);
  if (idColumn && !ID_TYPES.includes(idColumn.type)) {
    messages.push(
      errors.unexpected(
        command.location,
        i18n.translate('esqlLanguage.commands.into.validation.idColumnType', {
          defaultMessage:
            'INTO column [{column}] must be of type [keyword] or [text], found [{type}]',
          values: { column: ID_COLUMN, type: idColumn.type },
        })
      )
    );
  }

  const destinationRule =
    destination && DESTINATION_RULES.find(({ matches }) => matches(destination));
  if (destination && destinationRule) {
    messages.push(
      errors.unexpected(destination.location, destinationRule.getMessage(destination.name))
    );
  }

  if (namedParameters && isMap(namedParameters)) {
    // Option names are case-insensitive in Elasticsearch.
    const optionError = validateMap(namedParameters, INTO_MAP_DEFINITION, {
      caseInsensitiveNames: true,
    });
    if (optionError) {
      messages.push(optionError);
    }
  }

  return messages;
};
