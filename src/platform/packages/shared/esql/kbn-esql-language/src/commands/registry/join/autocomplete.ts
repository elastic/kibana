/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { isColumn, isSource, isSubQuery, Parser, Walker } from '@elastic/esql';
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
  areJoinKeyTypesCompatible,
  getJoinTargetQuery,
  getOnOption,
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
import { buildFieldsDefinitionsWithMetadata, suggestForExpression } from '../../definitions/utils';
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
    if (position.pos === 'on_expression' && callbacks?.getColumnsForSubquery && context) {
      const target = getJoinTargetQuery(command, context.namedSubqueries);
      if (!target) return [];
      const right = await callbacks.getColumnsForSubquery(target);
      return suggestJoinKeys(command, context.columns, right, query, cursorPosition);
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
        const createIndexCommandSuggestion = getLookupIndexCreateSuggestion(
          lookupIndexName,
          cursorPosition - lookupIndexName.length
        );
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
      return [suggestOnKeyword(query, commandText, cursorPosition)];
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

function getFullJoin(query: string, command: ESQLAstAllCommands) {
  const join = Walker.find(
    Parser.parse(query).root,
    (node) =>
      node.type === 'command' && node.name === 'join' && node.location.min === command.location.min
  );
  return join?.type === 'command' && supportsRegularJoinTarget(join) ? join : undefined;
}

/** Suggests ON, consuming a partial or existing ON at the cursor and never earlier text. */
function suggestOnKeyword(query: string, commandText: string, cursor: number): ISuggestionItem {
  const typed = commandText.match(/\s(on?)$/i)?.[1] ?? '';
  const following = query.slice(cursor).match(/^(\w*)[ \t]*/);
  const replacesKeyword = (typed + (following?.[1] ?? '')).toUpperCase() === 'ON';
  return withAutoSuggest({
    label: 'ON',
    text: 'ON ',
    detail: i18n.translate('esqlLanguage.esql.autocomplete.join.onKeyword', {
      defaultMessage: 'Specify JOIN field conditions',
    }),
    kind: 'Keyword',
    rangeToReplace: {
      start: cursor - typed.length,
      end: replacesKeyword ? cursor + (following?.[0].length ?? 0) : cursor,
    },
  });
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
    const join = getFullJoin(query, command);
    const fullTarget = join?.args[0];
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

function suggestJoinKeys(
  command: ESQLAstJoinCommand,
  left: ICommandContext['columns'],
  right: ICommandContext['columns'],
  query: string,
  cursor: number
): ISuggestionItem[] {
  const on = getOnOption(command);
  if (!on) return [];

  const remaining = new Map(
    [...left].filter(([name, { type }]) => {
      const other = right.get(name);
      return other && type !== 'unsupported' && areJoinKeyTypesCompatible(type, other.type);
    })
  );

  // Only inspect separators between AST nodes so quoted keys can contain commas.
  const gap = (start: number, end: number) =>
    query
      .slice(start, end)
      .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
      .trim();
  // Column locations exclude wrapping parentheses, as in `ON (key)`.
  const unwrap = (min: number, max: number): [number, number] => {
    const open = query.slice(0, min).match(/\(\s*$/);
    const close = query.slice(max + 1, cursor).match(/^\s*\)/);
    return open && close ? unwrap(min - open[0].length, max + close[0].length) : [min, max];
  };
  let previousEnd = on.location.min + 2;
  let start = cursor;
  let end = cursor;
  let lastIsWrapped = false;
  const last = on.args.at(-1);
  for (const key of on.args) {
    if (Array.isArray(key)) return [];
    if (key === last && key.type === 'unknown') break;
    if (!isColumn(key)) return [];
    const [min, max] = unwrap(key.location.min, key.location.max);
    const separator = gap(previousEnd, min);
    if (separator !== (key === on.args[0] ? '' : ',')) return [];
    previousEnd = max + 1;
    lastIsWrapped = max > key.location.max;
    if (key === last && previousEnd === cursor && !lastIsWrapped) {
      start = key.location.min;
    } else if (!remaining.delete(key.name)) {
      return [];
    }
  }

  const trailing = gap(previousEnd, cursor);
  if (isColumn(last) && (previousEnd < cursor || lastIsWrapped) && !trailing) {
    const next = query.slice(cursor).trimStart();
    if (next.startsWith(',')) return [];
    const suggestions = next.startsWith('|') ? [] : [...newLineAndPipeCompleteItems];
    if (remaining.size) suggestions.unshift(withAutoSuggest({ ...commaCompleteItem, text: ', ' }));
    return suggestions.map((item) => ({ ...item, rangeToReplace: { start: cursor, end: cursor } }));
  }
  // Unfinished dotted and quoted names can be parsed as an unknown node.
  const partial =
    trailing.startsWith(',') && isColumn(on.args[0]) ? trailing.slice(1).trimStart() : trailing;
  if (partial.startsWith(',')) return [];
  const typed = partial.replace(/^[(\s]+/, '');
  if (typed) start = cursor - typed.length;

  // A prefix parse omits the rest of the active key and keys after the cursor.
  const fullJoin = cursor < query.length ? getFullJoin(query, command) : undefined;
  if (fullJoin) {
    for (const key of getOnOption(fullJoin)?.args ?? []) {
      if (!isColumn(key) || key.location.max < cursor) continue;
      const { min, max } = key.location;
      if (min > cursor && gap(cursor, min).includes(',')) {
        remaining.delete(key.name);
      } else {
        if (query.slice(cursor, min).trim()) return [];
        start = Math.min(cursor, min);
        end = max + 1;
      }
    }
  }
  if (/[\r\n]/.test(query.slice(start, end))) return [];
  return buildFieldsDefinitionsWithMetadata([...remaining.values()], [], {
    advanceCursor: !/[\s,]/.test(query[end] ?? ''),
    openSuggestions: end === query.length,
  }).map((item) => ({ ...item, rangeToReplace: { start, end } }));
}
