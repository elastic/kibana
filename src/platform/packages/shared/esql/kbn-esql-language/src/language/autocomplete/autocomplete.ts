/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { ControlTriggerSource, ESQLVariableType, type ESQLCallbacks } from '@kbn/esql-types';
import type { LicenseType } from '@kbn/licensing-types';
import { EsqlQuery, isHeaderCommand, Walker } from '@elastic/esql';
import type { ESQLColumn, ESQLCommandOption, ESQLAstAllCommands } from '@elastic/esql/types';
import { esqlCommandRegistry } from '../../commands';
import { getCommandAutocompleteDefinitions } from '../../commands/registry/complete_items';
import { SuggestionOrderingEngine, SuggestionCategory } from './utils';
import { ESQL_VARIABLES_PREFIX } from '../../commands/registry/constants';
import {
  getPatternQueryMode,
  getExplicitApproximation,
  type PatternQueryMode,
  getRecommendedQueriesSuggestionsFromStaticTemplates,
} from '../../commands/registry/options/recommended_queries';
import type {
  ESQLColumnData,
  GetColumnsByTypeFn,
  ISuggestionItem,
} from '../../commands/registry/types';
import { getControlSuggestionIfSupported } from '../../commands/definitions/utils';
import { getAutocompleteCursorContext } from '../shared/parse_for_autocomplete_query';
import { getFromCommandHelper } from '../shared/resources_helpers';
import { getCommandContext } from './get_command_context';
import { mapRecommendedQueriesFromExtensions } from './recommended_queries_helpers';
import { getQueryForFields } from '../shared/get_query_for_fields';
import type { ColumnsMap, GetColumnMapFn } from '../shared/columns_retrieval_helpers';
import { getColumnsByTypeRetriever } from '../shared/columns_retrieval_helpers';
import { getUnmappedFieldsStrategy } from '../../commands/definitions/utils/settings';
import {
  getNamedSubqueries,
  type NamedSubquery,
} from '../../commands/definitions/utils/named_subqueries';
import { isTimeseriesSourceCommand } from '../../commands/definitions/utils/timeseries_check';
import { attachReplacementRanges, ReplacementRangeStrategyKind } from './utils/prefix_range';

function isSourceCommandSuggestion({ label }: { label: string }) {
  const sourceCommands = esqlCommandRegistry
    .getSourceCommandNames()
    .map((cmd) => cmd.toUpperCase());

  return sourceCommands.includes(label);
}
function isHeaderCommandSuggestion({ label }: { label: string }) {
  return esqlCommandRegistry.getCommandByName(label.toLowerCase())?.metadata.type === 'header';
}

const orderingEngine = new SuggestionOrderingEngine();

export async function suggest(
  fullText: string,
  offset: number,
  resourceRetriever?: ESQLCallbacks
): Promise<ISuggestionItem[]> {
  const { innerText, root, astContext, tokens } = getAutocompleteCursorContext(fullText, offset);

  if (astContext.type === 'comment') {
    return [];
  }

  const completedHeader = root.header?.filter(({ location }) => location.max < offset);
  // Keep the current pipeline's fields and the outer header commands completed before the cursor.
  const astForFields = { ...astContext.astForContext, header: completedHeader };

  const { getColumnsByType, getColumnMap } = getColumnsByTypeRetriever(
    getQueryForFields(innerText, astForFields),
    innerText,
    resourceRetriever
  );

  const supportsControls = resourceRetriever?.canSuggestVariables?.() ?? false;
  const getVariables = resourceRetriever?.getVariables;

  const activeProduct = resourceRetriever?.getActiveProduct?.();
  const licenseInstance = await resourceRetriever?.getLicense?.();
  const hasMinimumLicenseRequired = licenseInstance
    ? (license: LicenseType) => licenseInstance.hasAtLeast(license)
    : undefined;

  const patternModeForCompletion = (): PatternQueryMode => {
    const mode = getPatternQueryMode(licenseInstance, activeProduct);
    // Completing a pipeline preserves the SET already in its header.
    return mode === 'approximate' && getExplicitApproximation(root) !== undefined ? 'exact' : mode;
  };

  if (astContext.type === 'newCommand') {
    // propose main commands here
    // resolve particular commands suggestions after
    // filter source commands if already defined

    const isStartingSubquery =
      astContext.isCursorInSubquery && !astContext.astForContext.commands.length;
    const precedingCommandNames = new Set(
      [...(completedHeader ?? []), ...astContext.astForContext.commands].map(({ name }) => name)
    );

    const commands = esqlCommandRegistry
      .getAllCommands({
        isStartingSubquery,
        queryContainsSubqueries: astContext.queryContainsSubqueries,
      })
      .filter((command) => {
        const license = command.metadata?.license;
        const observabilityTier = command.metadata?.observabilityTier;

        // Check license requirements
        const hasLicenseAccess =
          !license || hasMinimumLicenseRequired?.(license.toLocaleLowerCase() as LicenseType);

        // Check observability tier requirements
        const hasObservabilityAccess =
          !observabilityTier ||
          !activeProduct ||
          activeProduct.type !== 'observability' ||
          activeProduct.tier === observabilityTier.toLocaleLowerCase();

        return hasLicenseAccess && hasObservabilityAccess;
      })
      .filter((command) => {
        // Commands that require a TS source are only suggested when the source command is TS
        if (command.metadata?.requiresTimeseriesSource) {
          return (
            astContext.astForContext.commands.length > 0 &&
            isTimeseriesSourceCommand(astContext.astForContext.commands)
          );
        }
        return true;
      })
      .filter((command) => {
        // Check completed header commands as well as commands in the current pipeline.
        const hiddenAfter = command.metadata?.hiddenAfterCommands;
        return !hiddenAfter?.some((name) => precedingCommandNames.has(name));
      })
      .map((command) => command.name);

    const suggestions = getCommandAutocompleteDefinitions(commands);

    if (!astContext.astForContext.commands.length) {
      if (isStartingSubquery) {
        return suggestions;
      }

      // Root level empty state: show source commands + recommended queries
      const recommendedQueriesSuggestions: ISuggestionItem[] = [];
      const fromCommand = await getFromCommandHelper(resourceRetriever);

      const { getColumnsByType: getColumnsByTypeEmptyState } = getColumnsByTypeRetriever(
        EsqlQuery.fromSrc(fromCommand).ast,
        innerText,
        resourceRetriever
      );
      const editorExtensions = (await resourceRetriever?.getEditorExtensions?.(
        fromCommand + ' '
      )) ?? {
        recommendedQueries: [],
      };
      const recommendedQueriesSuggestionsFromExtensions = mapRecommendedQueriesFromExtensions(
        editorExtensions.recommendedQueries
      );

      const recommendedQueriesSuggestionsFromStaticTemplates =
        await getRecommendedQueriesSuggestionsFromStaticTemplates(
          getColumnsByTypeEmptyState,
          fromCommand,
          patternModeForCompletion()
        );
      recommendedQueriesSuggestions.push(
        ...recommendedQueriesSuggestionsFromExtensions,
        ...recommendedQueriesSuggestionsFromStaticTemplates
      );

      const headerCommandsSuggestions = suggestions.filter(isHeaderCommandSuggestion);
      const rootLevelSuggestions: ISuggestionItem[] = [
        ...suggestions.filter(isSourceCommandSuggestion),
        ...recommendedQueriesSuggestions,
      ].map((suggestion) => ({
        ...suggestion,
        replacementRangeStrategy: { kind: ReplacementRangeStrategyKind.ROOT_QUERY },
      }));

      const rootLevelQuerySuggestions = attachReplacementRanges(innerText, rootLevelSuggestions, {
        fullText,
        offset,
        tokens,
      });

      return orderingEngine.sort([...headerCommandsSuggestions, ...rootLevelQuerySuggestions], {
        command: '',
      });
    }

    return suggestions.filter(
      (def) => !isSourceCommandSuggestion(def) && !isHeaderCommandSuggestion(def)
    );
  }

  // ToDo: Reconsider where it belongs when this is resolved https://github.com/elastic/kibana/issues/216492
  const lastCharacterTyped = innerText[innerText.length - 1];
  let controlSuggestions: ISuggestionItem[] = [];
  if (lastCharacterTyped === ESQL_VARIABLES_PREFIX) {
    const secondToLastCharacter = innerText[innerText.length - 2];
    const variableType =
      secondToLastCharacter === ESQL_VARIABLES_PREFIX
        ? ESQLVariableType.FIELDS
        : ESQLVariableType.VALUES;
    controlSuggestions = getControlSuggestionIfSupported(
      Boolean(supportsControls),
      variableType,
      ControlTriggerSource.QUESTION_MARK,
      getVariables?.(),
      false
    );

    return orderingEngine.sort(controlSuggestions, { command: '' });
  }

  if (astContext.type === 'expression') {
    let columnMapPromise: Promise<ColumnsMap> | undefined;
    const getColumnMapOnce = () => {
      if (!columnMapPromise) {
        columnMapPromise = getColumnMap();
      }

      return columnMapPromise;
    };

    const commands = [...(root.header ?? []), ...astContext.astForContext.commands];
    const commandsSpecificSuggestions = await getSuggestionsWithinCommandExpression(
      fullText,
      commands,
      astContext,
      getColumnsByType,
      getColumnMapOnce,
      resourceRetriever,
      offset,
      hasMinimumLicenseRequired,
      // Only the LET bindings completed before the cursor can be referenced.
      getNamedSubqueries(completedHeader),
      astContext.command.name === 'from' ? patternModeForCompletion() : undefined
    );

    const lineStart = fullText.lastIndexOf('\n', offset - 1) + 1;
    const isAtStartOfLine = fullText.slice(lineStart, offset).trim() === '';
    const visibleSuggestions = isAtStartOfLine
      ? commandsSpecificSuggestions.filter((s) => s.category !== SuggestionCategory.NEW_LINE)
      : commandsSpecificSuggestions;

    return attachReplacementRanges(innerText, visibleSuggestions, {
      commandContext: { columns: await getColumnMapOnce() },
      tokens,
    });
  }
  return [];
}

function findNewUserDefinedColumn(userDefinedColumns: Set<string>) {
  let autoGeneratedColumnCounter = 0;
  let name = `col${autoGeneratedColumnCounter++}`;
  while (userDefinedColumns.has(name)) {
    name = `col${autoGeneratedColumnCounter++}`;
  }
  return name;
}

async function getSuggestionsWithinCommandExpression(
  fullText: string,
  commands: ESQLAstAllCommands[],
  astContext: {
    command: ESQLAstAllCommands;
    option?: ESQLCommandOption;
    isCursorInSubquery: boolean;
  },
  getColumnsByType: GetColumnsByTypeFn,
  getColumnMap: GetColumnMapFn,
  callbacks?: ESQLCallbacks,
  offset?: number,
  hasMinimumLicenseRequired?: (minimumLicenseRequired: LicenseType) => boolean,
  namedSubqueries: readonly NamedSubquery[] = [],
  patternQueryMode?: PatternQueryMode
) {
  const innerText = fullText.substring(0, offset);
  const commandDefinition = esqlCommandRegistry.getCommandByName(astContext.command.name);

  if (!commandDefinition) {
    return [];
  }

  // collect all fields + userDefinedColumns to suggest
  const columnMap: Map<string, ESQLColumnData> = await getColumnMap();
  const references = { columns: columnMap };

  const getSuggestedUserDefinedColumnName = () => {
    const allUserDefinedColumns = new Set(
      Walker.findAll(commands, (node) => node.type === 'column').map((col) =>
        (col as ESQLColumn).parts.join('.')
      )
    );
    return findNewUserDefinedColumn(allUserDefinedColumns);
  };

  const headers = commands.filter((cmd) => isHeaderCommand(cmd));
  const unmappedFieldsStrategy = getUnmappedFieldsStrategy(headers);

  // Get the context that might be needed by the command itself
  const additionalCommandContext = await getCommandContext(
    astContext.command,
    innerText,
    callbacks
  );

  const isInsideSubquery = astContext.isCursorInSubquery; // We only show resource browser suggestions in the main query
  const canSuggestResourceBrowser = (await callbacks?.canSuggestResourceBrowser?.()) ?? false;

  const context = {
    ...references,
    ...additionalCommandContext,
    patternQueryMode,
    activeProduct: callbacks?.getActiveProduct?.(),
    isCursorInSubquery: astContext.isCursorInSubquery,
    isFieldsBrowserEnabled: canSuggestResourceBrowser && !isInsideSubquery,
    unmappedFieldsStrategy,
    isTimeseriesSource: isTimeseriesSourceCommand(commands.filter((cmd) => cmd.type === 'command')),
    namedSubqueries,
  };

  // Wrap getColumnsByType so the fields browser option is injected from context;
  // command autocompletes and getFieldsSuggestions stay agnostic.
  const getByTypeWithContext: GetColumnsByTypeFn = (type, ignored, options) =>
    getColumnsByType(type, ignored, {
      ...options,
      isFieldsBrowserEnabled: context.isFieldsBrowserEnabled,
    });

  // does it make sense to have a different context per command?
  const suggestions = await commandDefinition.methods.autocomplete(
    fullText,
    astContext.command,
    {
      getByType: getByTypeWithContext,
      getSuggestedUserDefinedColumnName,
      getColumnsForQuery: callbacks?.getColumnsFor
        ? async (query: string) => {
            return await callbacks.getColumnsFor!({ query });
          }
        : undefined,
      hasMinimumLicenseRequired,
      getKqlSuggestions: callbacks?.getKqlSuggestions,
      canCreateLookupIndex: callbacks?.canCreateLookupIndex,
      canSuggestResourceBrowser: callbacks?.canSuggestResourceBrowser,
      isServerless: callbacks?.isServerless,
    },
    context,
    offset
  );

  // Apply context-aware ordering
  const orderedSuggestions = orderingEngine.sort(suggestions, {
    command: astContext.command.name.toUpperCase(),
    location: astContext.option?.name.toUpperCase(),
  });

  return orderedSuggestions;
}
