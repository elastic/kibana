/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import { SOURCES_TYPES, type ESQLSourceResult } from '@kbn/esql-types';
import { isMap, isOptionNode } from '@elastic/esql';
import type { ESQLAstAllCommands, ESQLAstIntoCommand } from '@elastic/esql/types';
import type { MapParameters } from '../../definitions/utils/autocomplete/map_expression';
import { getCommandMapExpressionSuggestions } from '../../definitions/utils/autocomplete/map_expression';
import { getSourceSuggestions } from '../../definitions/utils/sources';
import { endsWithWhitespace } from '../../definitions/utils/regex';
import {
  buildAddValuePlaceholder,
  buildMapValueCompleteItem,
  withCompleteItem,
} from '../complete_items';
import type { ICommandCallbacks, ICommandContext, ISuggestionItem } from '../types';

export enum IntoPosition {
  DESTINATION = 'destination',
  AFTER_DESTINATION = 'after_destination',
  AFTER_WITH_KEYWORD = 'after_with_keyword',
  WITHIN_OPTIONS = 'within_options',
  AFTER_COMMAND = 'after_command',
}

export const getPosition = (
  command: ESQLAstIntoCommand,
  innerText: string,
  cursorPosition: number
): IntoPosition => {
  const withOption = command.args.find((arg) => !Array.isArray(arg) && isOptionNode(arg));

  if (withOption) {
    const map = command.namedParameters;
    if (!map || !isMap(map) || (map.incomplete && !map.text)) {
      return IntoPosition.AFTER_WITH_KEYWORD;
    }
    const isWithinMap = map.incomplete
      ? !(map.text.trimEnd().endsWith('}') && cursorPosition > map.location.max)
      : cursorPosition <= map.location.max;
    return isWithinMap ? IntoPosition.WITHIN_OPTIONS : IntoPosition.AFTER_COMMAND;
  }

  const { destination } = command;
  // Still typing the destination: `INTO`, `INTO `, `INTO des`.
  if (!destination || !endsWithWhitespace(innerText)) {
    return IntoPosition.DESTINATION;
  }
  return IntoPosition.AFTER_DESTINATION;
};

// Built lazily: the registry imports this file while `complete_items` is still loading.
const getMapParameters = (): MapParameters => ({
  collisions: {
    type: 'string',
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.collisionsDescription', {
      defaultMessage: 'What happens when the document ID already exists',
    }),
    suggestions: ['abort', 'replace', 'keep'].map((value) => buildMapValueCompleteItem(value)),
  },
  refresh: {
    type: 'boolean',
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.refreshDescription', {
      defaultMessage: 'Refresh the destination after the last bulk operation',
    }),
    suggestions: [buildMapValueCompleteItem('true'), buildMapValueCompleteItem('false')],
  },
  keep_going: {
    type: 'boolean',
    description: i18n.translate('esqlLanguage.commands.into.autocomplete.keepGoingDescription', {
      defaultMessage: 'Continue if a row cannot be written',
    }),
    suggestions: [buildMapValueCompleteItem('true'), buildMapValueCompleteItem('false')],
  },
});

// Remote sources (`cluster:index`) are rejected by INTO, and an integration is a package name, not
// an index. Both come with the shared source list, so they are left out of the destination.
const getWritableSources = (sources: ESQLSourceResult[]): ESQLSourceResult[] =>
  sources.filter(
    ({ name, type, dataStreams }) =>
      !name.includes(':') && type !== SOURCES_TYPES.INTEGRATION && !dataStreams?.length
  );

export async function autocomplete(
  query: string,
  command: ESQLAstAllCommands,
  _callbacks?: ICommandCallbacks,
  context?: ICommandContext,
  cursorPosition: number = query.length
): Promise<ISuggestionItem[]> {
  const innerText = query.substring(0, cursorPosition);

  switch (getPosition(command as ESQLAstIntoCommand, innerText, cursorPosition)) {
    case IntoPosition.DESTINATION:
      // The trailing space moves the cursor past the destination, so WITH is suggested next.
      return getSourceSuggestions(getWritableSources(context?.sources ?? []), []).map(
        (suggestion) => ({
          ...suggestion,
          text: `${suggestion.text} `,
        })
      );

    case IntoPosition.AFTER_DESTINATION:
      // INTO must be the last command, so no pipe is suggested.
      return [withCompleteItem];

    case IntoPosition.AFTER_WITH_KEYWORD:
      return [buildAddValuePlaceholder('config')];

    case IntoPosition.WITHIN_OPTIONS:
      return getCommandMapExpressionSuggestions(innerText, getMapParameters());

    case IntoPosition.AFTER_COMMAND:
      return [];
  }
}
