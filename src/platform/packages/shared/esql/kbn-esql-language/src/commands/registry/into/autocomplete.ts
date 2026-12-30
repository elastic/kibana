/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLSourceResult } from '@kbn/esql-types';
import { isOptionNode } from '@elastic/esql';
import type { ESQLAstAllCommands, ESQLAstIntoCommand } from '@elastic/esql/types';
import type {
  MapParameters,
  MapParameterValues,
} from '../../definitions/utils/autocomplete/map_expression';
import { getCommandMapExpressionSuggestions } from '../../definitions/utils/autocomplete/map_expression';
import { getSourceSuggestions } from '../../definitions/utils/sources';
import { endsWithWhitespace } from '../../definitions/utils/regex';
import {
  buildAddValuePlaceholder,
  buildMapValueCompleteItem,
  withCompleteItem,
} from '../complete_items';
import type { ICommandCallbacks, ICommandContext, ISuggestionItem } from '../types';
import { INTO_OPTIONS } from './options';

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
    // After `WITH` and before `{`, the parser gives an empty incomplete map, or none.
    if (!map?.text) {
      return IntoPosition.AFTER_WITH_KEYWORD;
    }
    // An unclosed map reaches the cursor, a closed one ends at its `}`.
    const isWithinMap = map.incomplete || cursorPosition <= map.location.max;
    return isWithinMap ? IntoPosition.WITHIN_OPTIONS : IntoPosition.AFTER_COMMAND;
  }

  const { destination } = command;
  // Still typing the destination: `INTO`, `INTO `, `INTO des`.
  if (!destination) {
    return IntoPosition.DESTINATION;
  }
  // Whitespace after the destination, even with a partial keyword typed (`INTO dest W`), means the
  // destination is done.
  return /^\s/.test(innerText.slice(destination.location.max + 1))
    ? IntoPosition.AFTER_DESTINATION
    : IntoPosition.DESTINATION;
};

// Built lazily: the registry imports this file while `complete_items` is still loading.
const getMapParameters = (): MapParameters =>
  Object.fromEntries(
    INTO_OPTIONS.map(({ name, valueType, values, description }): [string, MapParameterValues] => [
      name,
      {
        type: valueType === 'boolean' ? 'boolean' : 'string',
        description,
        suggestions: (valueType === 'boolean' ? ['true', 'false'] : values).map((value) =>
          buildMapValueCompleteItem(value)
        ),
      },
    ])
  );

// Remote sources (`cluster:index`) are rejected by INTO, and an integration (a source with data
// streams) is a package name, not an index. Both come with the shared source list.
const getWritableSources = (sources: ESQLSourceResult[]): ESQLSourceResult[] =>
  sources.filter(({ name, dataStreams }) => !name.includes(':') && !dataStreams?.length);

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

    case IntoPosition.AFTER_WITH_KEYWORD: {
      const placeholder = buildAddValuePlaceholder('config');
      if (endsWithWhitespace(innerText)) {
        return [placeholder];
      }
      // Right after `WITH`: keep the typed word and add the space before the `{`.
      return [
        {
          ...placeholder,
          text: ` ${placeholder.text}`,
          filterText: undefined,
          preserveTypedPrefix: true,
        },
      ];
    }

    case IntoPosition.WITHIN_OPTIONS:
      return getCommandMapExpressionSuggestions(innerText, getMapParameters(), false, true);

    case IntoPosition.AFTER_COMMAND:
      return [];
  }
}
