/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import type { ESQLFieldWithMetadata } from '@kbn/esql-types';
import type { ESQLAstAllCommands, ESQLAstJoinCommand } from '@elastic/esql/types';
import { withAutoSuggest } from '../../definitions/utils/autocomplete/suggestion_commands';
import {
  type ICommandCallbacks,
  type ISuggestionItem,
  type ICommandContext,
  Location,
  SuggestionCategory,
} from '../types';
import { newLineAndPipeCompleteItems, commaCompleteItem } from '../complete_items';
import {
  createEnrichedContext,
  createEnrichedGetByType,
  getFullCommandMnemonics,
  getPosition,
  isCommonField,
} from './utils';
import { specialIndicesToSuggestions } from '../../definitions/utils/sources';
import { esqlCommandRegistry } from '..';
import { suggestForExpression } from '../../definitions/utils/autocomplete/expressions/suggestion_engine';
import { COORDINATOR_LOOKUP_JOIN_PREFIX } from '../../definitions/constants';

const COORDINATOR_LOOKUP_JOIN_QUALIFIER = `${COORDINATOR_LOOKUP_JOIN_PREFIX}:`;

export async function autocomplete(
  query: string,
  command: ESQLAstAllCommands,
  callbacks?: ICommandCallbacks,
  context?: ICommandContext,
  cursorPosition: number = query.length
): Promise<ISuggestionItem[]> {
  if (!callbacks?.getByType || !callbacks?.getColumnsForQuery) {
    return [];
  }
  const innerText = query.substring(0, cursorPosition);
  let commandText: string = innerText;

  if (command.location) {
    commandText = innerText.slice(command.location.min);
  }

  const position = getPosition(commandText, command, cursorPosition);

  switch (position.pos) {
    case 'type':
    case 'after_type':
    case 'mnemonic': {
      const joinCommandDefinition = esqlCommandRegistry.getCommandByName('join');
      const allMnemonics = getFullCommandMnemonics(joinCommandDefinition!);
      const filteredMnemonics = allMnemonics.filter(([mnemonic]) =>
        mnemonic.startsWith(commandText.toUpperCase())
      );

      if (!filteredMnemonics.length) {
        return [];
      }

      return filteredMnemonics.map(([mnemonic, description], i) =>
        withAutoSuggest({
          label: mnemonic,
          text: mnemonic + ' $0',
          asSnippet: true,
          detail: description,
          kind: 'Keyword',
        })
      );
    }

    case 'after_mnemonic':
    case 'index': {
      const words = commandText.split(' ');
      const indexNameInput = words[words.length - 1] ?? '';
      const joinSources = context?.joinSources;
      const suggestions: ISuggestionItem[] = [];
      // _coordinator: is a lookup target qualifier, not part of the index name to create.
      const lookupIndexName = indexNameInput.startsWith(COORDINATOR_LOOKUP_JOIN_QUALIFIER)
        ? indexNameInput.slice(COORDINATOR_LOOKUP_JOIN_QUALIFIER.length)
        : indexNameInput;

      const canCreate = (await callbacks?.canCreateLookupIndex?.(lookupIndexName)) ?? false;

      const indexAlreadyExists = joinSources?.some(
        (source) => source.name === lookupIndexName || source.aliases.includes(lookupIndexName)
      );
      if (canCreate && !indexAlreadyExists) {
        const createIndexCommandSuggestion = getLookupIndexCreateSuggestion(lookupIndexName);
        suggestions.push(createIndexCommandSuggestion);
      }

      if (joinSources?.length) {
        const joinIndexesSuggestions = specialIndicesToSuggestions(joinSources);
        const isCompleteLookupIndex =
          indexNameInput &&
          joinIndexesSuggestions.some(
            ({ label }) => label.toLocaleLowerCase() === indexNameInput.toLocaleLowerCase()
          );

        if (!isCompleteLookupIndex) {
          suggestions.push(...joinIndexesSuggestions);
        }
      }

      return suggestions;
    }

    case 'after_index': {
      const suggestion: ISuggestionItem = withAutoSuggest({
        label: 'ON',
        text: 'ON ',
        detail: i18n.translate('esqlLanguage.esql.autocomplete.join.onKeyword', {
          defaultMessage: 'Specify JOIN field conditions',
        }),
        kind: 'Keyword',
      });

      return [suggestion];
    }

    case 'on_expression': {
      const joinCommand = command as ESQLAstJoinCommand;
      const expressionRoot = position.expression;

      // Create enriched getByType that includes lookup fields
      const enrichedGetByType = await createEnrichedGetByType(
        callbacks?.getByType ?? (() => Promise.resolve([])),
        joinCommand,
        (callbacks?.getColumnsForQuery ?? (() => Promise.resolve([]))) as (
          query: string
        ) => Promise<ESQLFieldWithMetadata[]>,
        context
      );

      // Create enriched context that includes lookup fields in columns map
      const enrichedContext = await createEnrichedContext(
        context,
        joinCommand,
        (callbacks?.getColumnsForQuery ?? (() => Promise.resolve([]))) as (
          query: string
        ) => Promise<ESQLFieldWithMetadata[]>
      );

      const { suggestions, computed } = await suggestForExpression({
        query,
        expressionRoot,
        command,
        cursorPosition,
        location: Location.JOIN,
        context: enrichedContext,
        callbacks: {
          ...callbacks,
          getByType: enrichedGetByType,
        },
        options: {
          preferredExpressionType: 'boolean',
        },
      });

      // Filter out AS operator - it's not valid in boolean expressions
      const filteredSuggestions = suggestions.filter(({ label }) => label !== 'AS');

      const { expressionType, isComplete, insideFunction } = computed;

      if (expressionRoot && !insideFunction) {
        const isBooleanComplete = expressionType === 'boolean' && isComplete;

        // Special case: single common field (exists in both source and lookup) is valid as shorthand for field = field
        const fieldIsCommon =
          expressionRoot.type === 'column' && isCommonField(expressionRoot.name, context);

        if (isBooleanComplete || (!isBooleanComplete && fieldIsCommon)) {
          filteredSuggestions.push(withAutoSuggest({ ...commaCompleteItem, text: ', ' }));
          filteredSuggestions.push(...newLineAndPipeCompleteItems);
        }
      }

      return filteredSuggestions;
    }
  }

  const suggestions: ISuggestionItem[] = [];

  return suggestions;
}

function getLookupIndexCreateSuggestion(indexName: string): ISuggestionItem {
  const clickToCreateLabel = i18n.translate(
    'esqlLanguage.esql.autocomplete.createLookupIndexDetailLabel',
    { defaultMessage: 'Click to create' }
  );

  return {
    label: indexName
      ? i18n.translate('esqlLanguage.esql.autocomplete.createLookupIndexWithName', {
          defaultMessage: 'Create lookup index "{indexName}"',
          values: { indexName },
        })
      : i18n.translate('esqlLanguage.esql.autocomplete.createLookupIndex', {
          defaultMessage: 'Create lookup index',
        }),
    text: indexName,
    kind: 'Issue',
    filterText: indexName,
    detail: clickToCreateLabel,
    category: SuggestionCategory.CUSTOM_ACTION,
    command: {
      id: `esql.lookup_index.create`,
      title: clickToCreateLabel,
      arguments: [{ indexName }],
    },
    incomplete: true,
  };
}
