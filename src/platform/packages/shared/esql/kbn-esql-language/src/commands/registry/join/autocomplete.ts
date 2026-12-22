/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { isSource, isSubQuery, Parser, Walker } from '@elastic/esql';
import { i18n } from '@kbn/i18n';
import type { ESQLFieldWithMetadata } from '@kbn/esql-types';
import type { ESQLAstAllCommands, ESQLAstJoinCommand } from '@elastic/esql/types';
import { withAutoSuggest } from '../../definitions/utils/autocomplete/helpers';
import { getLookupIndexCreateSuggestion } from '../../definitions/utils/autocomplete/helpers';
import type { ICommandCallbacks } from '../types';
import { type ISuggestionItem, type ICommandContext, Location } from '../types';
import {
  buildSubqueryCompleteItems,
  newLineAndPipeCompleteItems,
  commaCompleteItem,
} from '../complete_items';
import {
  createEnrichedContext,
  createEnrichedGetByType,
  getFullCommandMnemonics,
  getPosition,
  isCommonField,
  supportsRegularJoinTarget,
} from './utils';
import {
  buildDatasetsDefinitions,
  buildNamedSubqueriesDefinitions,
  buildViewsDefinitions,
  getSourceSuggestions,
  specialIndicesToSuggestions,
} from '../../definitions/utils/sources';
import { esqlCommandRegistry } from '..';
import { suggestForExpression } from '../../definitions/utils';
import { COORDINATOR_LOOKUP_JOIN_PREFIX } from '../../definitions/constants';

const COORDINATOR_LOOKUP_JOIN_QUALIFIER = `${COORDINATOR_LOOKUP_JOIN_PREFIX}:`;

export async function autocomplete(
  query: string,
  command: ESQLAstAllCommands,
  callbacks?: ICommandCallbacks,
  context?: ICommandContext,
  cursorPosition: number = query.length
): Promise<ISuggestionItem[]> {
  const start = command.location.min;
  const commandText = query.slice(start, cursorPosition);
  const position = getPosition(commandText, command, cursorPosition);

  if (position.pos === 'type' || position.pos === 'after_type' || position.pos === 'mnemonic') {
    const definition = esqlCommandRegistry.getCommandByName('join');
    if (!definition || /[\r\n]/.test(commandText)) return [];

    const prefix = commandText.toUpperCase().replace(/\s+/g, ' ');
    const suffix = query.slice(cursorPosition).match(/^\w*(?:[ \t]+join\b)?/i)?.[0] ?? '';
    return getFullCommandMnemonics(definition)
      .filter(([mnemonic]) => mnemonic.startsWith(prefix))
      .map(([mnemonic, description]) => {
        const end = mnemonic.startsWith(prefix + suffix.toUpperCase().replace(/\s+/g, ' '))
          ? cursorPosition + suffix.length
          : cursorPosition;
        return withAutoSuggest({
          label: mnemonic,
          rangeToReplace: { start, end },
          text: mnemonic + ' $0',
          asSnippet: true,
          detail: description,
          kind: 'Keyword',
        });
      });
  }

  if (supportsRegularJoinTarget(command)) {
    if (position.pos === 'after_mnemonic' || position.pos === 'index') {
      return suggestTargets(query, command, cursorPosition, callbacks, context);
    }
    if (position.pos !== 'after_index') return [];
  } else if (
    command.type !== 'command' ||
    command.commandType !== 'lookup' ||
    !callbacks?.getByType ||
    !callbacks.getColumnsForQuery
  ) {
    return [];
  }

  switch (position.pos) {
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

async function suggestTargets(
  query: string,
  command: ESQLAstAllCommands,
  cursor: number,
  callbacks?: ICommandCallbacks,
  context?: ICommandContext
): Promise<ISuggestionItem[]> {
  const target = command.args[0];
  const start = isSource(target) ? target.location.min : cursor;
  let end = cursor;

  // The cursor AST only contains the prefix of a target being edited.
  if (cursor < query.length && (start < cursor || !/^\s*[)|;]/.test(query.slice(cursor)))) {
    const join = Walker.find(
      Parser.parse(query).root,
      (node) =>
        node.type === 'command' &&
        node.name === 'join' &&
        node.location.min === command.location.min
    );
    const fullTarget = join?.type === 'command' ? join.args[0] : undefined;
    if (isSource(fullTarget) || isSubQuery(fullTarget)) {
      if (isSubQuery(fullTarget) && fullTarget.incomplete) return [];
      end = Math.max(cursor, fullTarget.location.max + 1);
      if (
        query.slice(cursor, fullTarget.location.min).trim() ||
        /[\r\n]/.test(query.slice(start, end))
      )
        return [];
    }
  }

  const [sources, views, datasets] = await Promise.all([
    callbacks?.getSources?.(),
    callbacks?.getViews?.(),
    callbacks?.getDatasets?.(),
  ]);
  const names = context?.namedSubqueries?.map(({ name }) => name) ?? [];
  const items = [
    ...buildNamedSubqueriesDefinitions(names),
    ...getSourceSuggestions(sources ?? [], names),
    ...buildViewsDefinitions(views?.views ?? [], names),
    ...buildDatasetsDefinitions(datasets?.datasets ?? [], names),
  ];
  if (!isSource(target)) items.push(...buildSubqueryCompleteItems());
  const separator = /^on\b/i.test(query.slice(end)) ? ' ' : '';
  return items.map((item) => ({
    ...item,
    text: item.text + separator,
    rangeToReplace: { start, end },
    ...(query[start] === '"' && { filterText: '"' + item.label + '"' }),
  }));
}
