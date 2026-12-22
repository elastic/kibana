/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { LicenseType } from '@kbn/licensing-types';
import type { ESQLCallbacks } from '@kbn/esql-types';
import type { ESQLCommand } from '@elastic/esql/types';
import { EsqlQuery, isList, isSubQuery, Walker, within } from '@elastic/esql';
import type { ESQLAstAllCommands } from '@elastic/esql/types';
import { esqlCommandRegistry } from '../../commands/registry';
import type { ICommandCallbacks } from '../../commands/registry/types';
import { UnmappedFieldsStrategy } from '../../commands/registry/types';
import { errors, getExpressionType, getMessageFromId } from '../../commands/definitions/utils';
import { UNRESOLVED_TYPES } from '../../commands/definitions/utils/expressions';
import { areCompatibleStringTypes } from '../../commands/definitions/utils/signatures';
import { getJoinTargetQuery, supportsRegularJoinTarget } from '../../commands/registry/join/utils';
import { QueryColumns, type ColumnsAfterCommandMemo } from '../../query_columns_service';
import { retrievePolicies, retrieveSources } from './resources';
import type { ReferenceMaps, ValidationOptions, ValidationResult } from './types';
import { getInSubqueries, getSubqueriesToValidate, type InSubqueryReference } from './subqueries';
import { getNamedSubqueries } from '../../commands/definitions/utils/named_subqueries';
import { getUnmappedFieldsStrategy } from '../../commands/definitions/utils/settings';
import { isTimeseriesSourceCommand } from '../../commands/definitions/utils/timeseries_check';
import { areNewUnmappedFieldsAllowed } from '../../query_columns_service/helpers';
import type { ESQLMessage } from '../../commands';

/**
 * ES|QL validation public API
 * It takes a query string and returns a list of messages (errors and warnings) after validate
 * The astProvider is optional, but if not provided the default one will be used.
 * This is useful for async loading the ES|QL parser and reduce the bundle size, or to swap grammar version.
 * As for the callbacks, while optional, the validation function will selectively ignore some errors types based on each callback missing.
 *
 * @param queryString - The query string to validate
 * @param callbacks - Optional callbacks for resource retrieval.
 * @param options.invalidateColumnsCache - Invalidates the columns metadata cache before validation. Has no effect if 'getColumnsFor' callback is not provided.
 *
 */
export async function validateQuery(
  queryString: string,
  callbacks?: ESQLCallbacks,
  options?: ValidationOptions
): Promise<ValidationResult> {
  return validateAst(queryString, callbacks, options);
}

function shouldValidateCallback<K extends keyof ESQLCallbacks>(
  callbacks: ESQLCallbacks | undefined,
  name: K
): boolean {
  return callbacks?.[name] !== undefined;
}

const canValidateSources = (callbacks: ESQLCallbacks | undefined): boolean =>
  shouldValidateCallback(callbacks, 'getSources') ||
  shouldValidateCallback(callbacks, 'getSourcesByName');

/**
 * This function will perform an high level validation of the
 * query AST. An initial syntax validation is already performed by the parser
 * while here it can detect things like function names, types correctness and potential warnings
 * @param ast A valid AST data structure
 */
async function validateAst(
  queryString: string,
  callbacks?: ESQLCallbacks,
  options?: ValidationOptions
): Promise<ValidationResult> {
  const messages: ESQLMessage[] = [];

  const parsingResult = EsqlQuery.fromSrc(queryString);
  const parserErrors = parsingResult.errors;

  /**
   * Some changes to the grammar deleted the literal names for some tokens.
   * This is a workaround to restore the literals that were lost.
   *
   * See https://github.com/elastic/elasticsearch/pull/124177 for context.
   */
  for (const error of parserErrors) {
    error.message = error.message.replace(/\bLP\b/, "'('");
    error.message = error.message.replace(/\bOPENING_BRACKET\b/, "'['");
  }

  const headerCommands = parsingResult.ast.header ?? [];

  const rootCommands = parsingResult.ast.commands;

  // The LET bindings of the header; empty when the query has none.
  const namedSubqueries = getNamedSubqueries(headerCommands);

  // The main query and the body of every LET, which Elasticsearch analyzes like the main query,
  // even when nothing reads the LET (it only warns). Keep all LET names so column resolution
  // can distinguish invalid references from physical indices. Only earlier SET commands apply.
  const pipelines = [
    { commands: rootCommands, header: headerCommands },
    ...namedSubqueries.map(({ command, query }) => ({
      commands: query.commands,
      header: headerCommands.filter(
        (entry) => entry.name === 'let' || entry.location.min < command.location.min
      ),
    })),
  ];

  // JOIN targets inherit the header but have an independent input pipeline.
  const joinPipelines: typeof pipelines = [];
  let needsLookupIndices = false;
  for (const { commands, header } of pipelines) {
    const joins = Walker.matchAll(commands, { type: 'command', name: 'join' }) as ESQLCommand[];
    for (const join of joins) {
      if (!supportsRegularJoinTarget(join)) {
        needsLookupIndices = true;
        continue;
      }
      const target = join.args[0];
      if (isSubQuery(target)) joinPipelines.push({ commands: target.child.commands, header });
    }
  }

  // Look up indices and policies in every pipeline: in `LET a = (FROM logs); ROW x = 1 | WHERE x IN
  // (FROM a)` only the body of `a` reads an index.
  const allCommands = pipelines.flatMap(({ commands }) => commands);
  const [sources, availablePolicies, joinIndices, timeSeriesSources, views, datasets, license] =
    await Promise.all([
      canValidateSources(callbacks)
        ? retrieveSources(allCommands, callbacks, namedSubqueries)
        : new Set<string>(),
      shouldValidateCallback(callbacks, 'getPolicies')
        ? retrievePolicies(allCommands, callbacks)
        : new Map(),
      needsLookupIndices && shouldValidateCallback(callbacks, 'getJoinIndices')
        ? callbacks?.getJoinIndices?.()
        : undefined,
      shouldValidateCallback(callbacks, 'getTimeseriesIndices')
        ? callbacks?.getTimeseriesIndices?.()
        : undefined,
      shouldValidateCallback(callbacks, 'getViews') ? callbacks?.getViews?.() : undefined,
      shouldValidateCallback(callbacks, 'getDatasets') ? callbacks?.getDatasets?.() : undefined,
      callbacks?.getLicense?.(),
    ]);
  const hasMinimumLicenseRequired = license
    ? (minimumLicenseRequired: LicenseType) => license.hasAtLeast(minimumLicenseRequired)
    : undefined;
  const sourceItems = [...sources].map((source) => ({ name: source, hidden: false }));

  const isRootTimeseries = isTimeseriesSourceCommand(rootCommands);

  // Validate the header commands
  for (const command of headerCommands) {
    const references: ReferenceMaps = {
      sources: sourceItems,
      namedSubqueries,
      columns: new Map(), // no columns available in header
      policies: availablePolicies,
      query: queryString,
      joinIndices: joinIndices?.indices || [],
      timeSeriesSources: timeSeriesSources?.indices,
      views: views?.views ?? [],
      datasets: datasets?.datasets ?? [],
    };

    const commandMessages = validateCommand(command, references, rootCommands, isRootTimeseries, {
      ...callbacks,
      hasMinimumLicenseRequired,
    });
    messages.push(...commandMessages);
  }

  const unmappedFieldsStrategyFromHeader = getUnmappedFieldsStrategy(headerCommands);

  /**
   * Even though we are validating single commands, we work with subqueries.
   *
   * The reason is that building the list of columns available in each command requires
   * the full command subsequence that precedes that command.
   */
  // Each subquery keeps the commands of its pipeline, which its command is validated against.
  const subqueries = [...joinPipelines, ...pipelines].flatMap(({ commands, header }) =>
    getSubqueriesToValidate(commands, header).map((subquery) => ({
      subquery,
      pipelineCommands: commands,
      pipelineHeader: header,
    }))
  );

  // Every subquery is a prefix of a pipeline, so the columns after each command are computed once
  // and reused by the longer prefixes. PROMQL reads the query text, hence one memo per text.
  const columnsMemos = new Map<string, ColumnsAfterCommandMemo>();
  const getColumnsOptions = (queryText: string) => {
    let columnsAfterCommandMemo = columnsMemos.get(queryText);
    if (!columnsAfterCommandMemo) {
      columnsAfterCommandMemo = new WeakMap();
      columnsMemos.set(queryText, columnsAfterCommandMemo);
    }
    return { ...options, columnsAfterCommandMemo };
  };

  for (const { subquery, pipelineCommands, pipelineHeader } of subqueries) {
    const currentCommand = subquery.commands[subquery.commands.length - 1];

    const regularJoin = supportsRegularJoinTarget(currentCommand);
    const subqueryForColumns =
      (currentCommand.name === 'join' && !regularJoin) || currentCommand.name === 'promql'
        ? subquery
        : { ...subquery, commands: subquery.commands.slice(0, -1) };

    const queryForColumns =
      currentCommand.name === 'promql'
        ? queryString.slice(0, currentCommand.location.max + 1)
        : queryString;

    const canGetColumns = shouldValidateCallback(callbacks, 'getColumnsFor');
    const columns = canGetColumns
      ? await new QueryColumns(
          subqueryForColumns,
          queryForColumns,
          callbacks,
          getColumnsOptions(queryForColumns)
        ).asMap()
      : new Map();

    const target =
      regularJoin && !currentCommand.incomplete && canGetColumns
        ? getJoinTargetQuery(currentCommand, namedSubqueries)
        : undefined;
    const joinRightColumns = target
      ? await new QueryColumns(
          { ...target, header: pipelineHeader },
          queryString,
          callbacks,
          options
        ).asMap()
      : undefined;

    const references: ReferenceMaps = {
      sources: sourceItems,
      namedSubqueries,
      columns,
      joinRightColumns,
      policies: availablePolicies,
      query: queryString,
      joinIndices: joinIndices?.indices || [],
      timeSeriesSources: timeSeriesSources?.indices,
      views: views?.views ?? [],
      datasets: datasets?.datasets ?? [],
    };

    const unmappedFieldsStrategy = areNewUnmappedFieldsAllowed(subqueryForColumns.commands)
      ? unmappedFieldsStrategyFromHeader
      : UnmappedFieldsStrategy.DEFAULT;

    const commandMessages = validateCommand(
      currentCommand,
      references,
      currentCommand.name === 'fork' ? subquery.commands : pipelineCommands,
      isTimeseriesSourceCommand(subquery.commands),
      {
        ...callbacks,
        hasMinimumLicenseRequired,
      },
      unmappedFieldsStrategy
    );
    messages.push(...commandMessages);

    // In `WHERE a IN (FROM index | KEEP b)`, the type of `a` must match the type of `b`.
    // Comparing them requires the columns the subquery returns, so drop the subqueries
    // that failed validation above: whatever columns they report would be misleading.
    const inSubqueries = getInSubqueries(currentCommand).filter(
      ({ query }) => !messages.some((message) => message.type === 'error' && within(message, query))
    );

    if (
      !currentCommand.incomplete &&
      inSubqueries.length > 0 &&
      shouldValidateCallback(callbacks, 'getColumnsFor')
    ) {
      // We need the columns the subquery returns, which nothing has computed yet.
      // Cheap anyway: its source columns were already cached earlier in this loop.
      // The pipeline header keeps SET settings such as unmapped_fields and the LETs it can read.
      const rightColumns = await Promise.all(
        inSubqueries.map(({ query }) =>
          new QueryColumns(
            { ...query, header: pipelineHeader },
            queryString,
            callbacks,
            getColumnsOptions(queryString)
          ).asMap()
        )
      );
      messages.push(
        ...validateInSubqueries(inSubqueries, columns, rightColumns, unmappedFieldsStrategy)
      );
    }
  }

  return {
    errors: [...parserErrors, ...messages.filter(({ type }) => type === 'error')],
    warnings: messages.filter(({ type }) => type === 'warning'),
  };
}

function validateInSubqueries(
  inSubqueries: InSubqueryReference[],
  columns: ReferenceMaps['columns'],
  rightColumns: Array<ReferenceMaps['columns']>,
  unmappedFieldsStrategy?: UnmappedFieldsStrategy
): ESQLMessage[] {
  const messages: ESQLMessage[] = [];

  for (let i = 0; i < inSubqueries.length; i++) {
    const { left } = inSubqueries[i];
    const leftExpressions = isList(left) && left.subtype === 'tuple' ? left.values : [left];
    const rightExpressions = [...rightColumns[i].values()];

    if (rightExpressions.length === 0) {
      continue;
    }

    if (leftExpressions.length !== rightExpressions.length) {
      messages.push(
        errors.byId('inSubqueryColumnCountMismatch', left.location, {
          expected: leftExpressions.length,
          actual: rightExpressions.length,
        })
      );
      continue;
    }

    for (let j = 0; j < leftExpressions.length; j++) {
      const leftExpression = leftExpressions[j];
      const rightExpression = rightExpressions[j];
      const leftType = getExpressionType(leftExpression, columns, unmappedFieldsStrategy);
      const rightType = rightExpression.type;

      if (
        UNRESOLVED_TYPES.has(leftType) ||
        UNRESOLVED_TYPES.has(rightType) ||
        leftType === rightType ||
        areCompatibleStringTypes(leftType, rightType)
      ) {
        continue;
      }

      messages.push(
        errors.byId('inSubqueryTypeMismatch', leftExpression.location, {
          leftField: leftExpression.text,
          leftType,
          rightField: rightExpression.name,
          rightType,
        })
      );
    }
  }

  return messages;
}

function validateCommand(
  command: ESQLAstAllCommands,
  references: ReferenceMaps,
  rootCommands: ESQLCommand[],
  isTimeseriesSource: boolean,
  callbacks?: ICommandCallbacks,
  unmappedFieldsStrategy?: UnmappedFieldsStrategy
): ESQLMessage[] {
  const messages: ESQLMessage[] = [];
  if (command.incomplete) {
    return messages;
  }
  // do not check the command exists, the grammar is already picking that up
  const commandDefinition = esqlCommandRegistry.getCommandByName(command.name);

  if (!commandDefinition) {
    return messages;
  }

  // Check license requirements for the command
  if (callbacks?.hasMinimumLicenseRequired) {
    const license = commandDefinition.metadata.license;

    if (license && !callbacks.hasMinimumLicenseRequired(license.toLowerCase() as LicenseType)) {
      messages.push(
        getMessageFromId({
          messageId: 'licenseRequired',
          values: {
            name: command.name.toUpperCase(),
            requiredLicense: license.toUpperCase(),
          },
          locations: command.location,
        })
      );
    }
  }

  const context = {
    columns: references.columns,
    joinRightColumns: references.joinRightColumns,
    policies: references.policies,
    sources: canValidateSources(callbacks) ? references.sources : undefined,
    namedSubqueries: references.namedSubqueries,
    joinSources: references.joinIndices,
    timeSeriesSources: references.timeSeriesSources,
    views: references.views,
    datasets: references.datasets,
    unmappedFieldsStrategy,
    isTimeseriesSource,
  };

  if (commandDefinition.methods.validate) {
    const allErrors = commandDefinition.methods.validate(
      command,
      rootCommands,
      context,
      callbacks,
      references.query
    );

    const filteredErrors = allErrors.filter((error) => {
      if (error.errorType === 'semantic' && error.requiresCallback) {
        return error.requiresCallback === 'getSources'
          ? canValidateSources(callbacks)
          : shouldValidateCallback(callbacks, error.requiresCallback as keyof ESQLCallbacks);
      }

      // All other errors pass through (syntax errors, untagged errors, etc.)
      return true;
    });

    messages.push(...filteredErrors);
  }

  // no need to check for mandatory options passed
  // as they are already validated at syntax level
  return messages;
}
