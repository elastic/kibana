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
import type { ESQLAst, ESQLAstAllCommands, ESQLAstIntoCommand } from '@elastic/esql/types';
import type { ESQLMessage } from '../../definitions/types';
import { errors } from '../../definitions/utils/errors';
import { validateMap } from '../../definitions/utils/validation/map';
import type { ICommandCallbacks, ICommandContext } from '../types';

const INTO_MAP_DEFINITION =
  "{name='collisions', values=[abort, replace, keep], description='What happens when the document ID already exists', type=[keyword]}" +
  "{name='refresh', description='Refresh the destination after the last bulk operation', type=[boolean]}" +
  "{name='keep_going', description='Continue if a row cannot be written', type=[boolean]}";

export const validate = (
  command: ESQLAstAllCommands,
  _ast: ESQLAst,
  _context?: ICommandContext,
  _callbacks?: ICommandCallbacks
): ESQLMessage[] => {
  const { destination, namedParameters } = command as ESQLAstIntoCommand;
  const messages: ESQLMessage[] = [];

  if (destination) {
    const { name, location, prefix, selector } = destination;
    if (prefix) {
      messages.push(
        errors.unexpected(
          location,
          i18n.translate('esqlLanguage.commands.into.validation.remoteDestination', {
            defaultMessage: 'INTO does not support a remote destination ["{name}"]',
            values: { name },
          })
        )
      );
    } else if (selector) {
      messages.push(
        errors.unexpected(
          location,
          i18n.translate('esqlLanguage.commands.into.validation.selectorDestination', {
            defaultMessage: 'INTO does not support a selector in the destination ["{name}"]',
            values: { name },
          })
        )
      );
    } else if (name.includes('*') || name.includes(',')) {
      messages.push(
        errors.unexpected(
          location,
          i18n.translate('esqlLanguage.commands.into.validation.multipleDestinations', {
            defaultMessage:
              'INTO needs a single index, alias or data stream, not a wildcard or a list ["{name}"]',
            values: { name },
          })
        )
      );
    }
  }

  if (namedParameters && isMap(namedParameters)) {
    const mapError = validateMap(namedParameters, INTO_MAP_DEFINITION);
    if (mapError) {
      messages.push(mapError);
    }
  }

  return messages;
};
