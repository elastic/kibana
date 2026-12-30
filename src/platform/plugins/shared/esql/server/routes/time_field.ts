/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { ESQLColumn, ESQLSearchResponse } from '@kbn/es-types';
import {
  getColumnsFromDescribeResponse,
  getIndexPatternFromESQLQuery,
  getProjectRoutingFromEsqlQuery,
  parseTimeFieldFromESQLQuery,
} from '@kbn/esql-utils';
import { Parser, isSubQuery, synth } from '@elastic/esql';
import {
  DESCRIBE_COLUMNS,
  getNamedSubqueries,
  getReferencedNamedSubqueries,
} from '@kbn/esql-language';
import { getErrorStatusCode } from '../metrics';

export const ES_TIMESTAMP_FIELD_NAME = '@timestamp';

// With subqueries each source is asked on its own: bounds the requests one query can start.
const MAX_SOURCES_TO_DESCRIBE = 100;

// What ES|QL answers when it cannot resolve the sources, or the column in a source that does not take
// it as unmapped. Such sources have no `@timestamp` time field, which is an answer and not a failure.
const isUnresolved = (error: unknown): boolean =>
  getErrorStatusCode(error) === 404 ||
  (error as { meta?: { body?: { error?: { type?: string } } } })?.meta?.body?.error?.type ===
    'verification_exception';

/**
 * Whether a column with this `DESCRIBE` role is a time field. `mixed`: the indices of a pattern disagree
 * on the role of the column, e.g. a date in most of them. A pattern with one such index keeps its time field.
 */
const isTimeRole = (role: unknown): boolean => role === 'time' || role === 'mixed';

/** Whether the described columns have `@timestamp` as a time column. */
export const hasTimestampTimeColumn = (columns: ESQLColumn[]): boolean => {
  const timestamp = columns.find(({ name }) => name === ES_TIMESTAMP_FIELD_NAME);
  return isTimeRole(timestamp?._meta?.[DESCRIBE_COLUMNS.role]);
};

/**
 * Whether the sources have a `@timestamp` time column, asked as
 * `FROM "<sources>" | KEEP @timestamp | DESCRIBE`. ES|QL resolves indices, views and datasets itself and,
 * as only that one column is kept, asks for that one field only. With `unmapped_fields` set to
 * `nullify`, sources without the column answer with an unmapped column, which has no role, instead
 * of an error. The sources are sent quoted, as a name can hold characters that would otherwise end
 * the source list (a `|` in date math).
 */
const describeHasTimeField = async ({
  client,
  sourceName,
  projectRouting,
  logger,
}: {
  client: ElasticsearchClient;
  sourceName: string;
  projectRouting: string | undefined;
  logger: Logger;
}): Promise<boolean> => {
  try {
    const response = (await client.esql.query({
      query: `SET unmapped_fields = "nullify"; ${synth.cmd`FROM ${sourceName}`} | KEEP ${ES_TIMESTAMP_FIELD_NAME} | DESCRIBE`,
      ...(projectRouting ? { project_routing: projectRouting } : {}),
    })) as unknown as ESQLSearchResponse;
    return hasTimestampTimeColumn(getColumnsFromDescribeResponse(response));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isUnresolved(error)) {
      logger.debug(`ES|QL timefield: "${sourceName}" has no time field: ${message}`, {
        tags: ['esql', 'timefield', 'describe'],
      });
      return false;
    }
    logger.error(`DESCRIBE of "${sourceName}" failed while resolving ES|QL timefield: ${message}`, {
      tags: ['esql', 'timefield', 'describe'],
      error: { stack_trace: error instanceof Error ? error.stack : undefined },
    });
    return false;
  }
};

export interface TimeFieldLookup {
  /** The time field the query names (`?_tstart` / `?_tend`, `TBUCKET`). */
  timeField?: string;
  /** The source lists to ask for `@timestamp`. The query has that time field when all of them have it. */
  sourceNames: string[];
  /**
   * The sources are read as one list (no subqueries), so the schema of the source command alone says
   * whether `@timestamp` is a time column.
   */
  isSingleSourceList: boolean;
  /** The query is its source command alone, so its own schema says whether `@timestamp` is a time column. */
  isSourceCommandOnly: boolean;
  projectRouting: string | undefined;
}

/**
 * What resolves the time field of a query: the field the query names or, without one, the sources to ask
 * for the default time field `@timestamp`.
 */
export const getTimeFieldLookup = (
  query: string,
  projectRouting: string | undefined
): TimeFieldLookup => {
  const lookup: TimeFieldLookup = {
    sourceNames: [],
    isSingleSourceList: false,
    isSourceCommandOnly: false,
    projectRouting: getProjectRoutingFromEsqlQuery(query) ?? projectRouting,
  };
  // Query is of the form "from index | where timefield >= ?_tstart".
  const timeField = parseTimeFieldFromESQLQuery(query);
  if (timeField) {
    return { ...lookup, timeField };
  }

  const { root, errors } = Parser.parse(query);
  const sourceCommand = root.commands.find(({ name }) => ['from', 'ts'].includes(name));
  if (!sourceCommand) {
    return lookup;
  }
  const sources = getIndexPatternFromESQLQuery(query);
  // A LET reference reads its body like a subquery.
  const hasSubqueries =
    sourceCommand.args.some(isSubQuery) ||
    getReferencedNamedSubqueries(sourceCommand, getNamedSubqueries(root.header)).length > 0;
  const splitSources = sources
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // In case of subqueries we need to check all sources separately. Otherwise the whole list is one
  // query, so ES|QL evaluates the sources together.
  const sourceNames = hasSubqueries ? [...new Set(splitSources)] : [sources].filter(Boolean);
  const isSingleSourceList = !hasSubqueries && sourceNames.length > 0;
  return {
    ...lookup,
    sourceNames,
    isSingleSourceList,
    // The parser leaves out a command it does not know, which Elasticsearch may still accept: only a
    // query without errors is known to be its source command alone.
    isSourceCommandOnly: isSingleSourceList && root.commands.length === 1 && errors.length === 0,
  };
};

/** `@timestamp` when every source of the lookup has it as a time column. */
export const resolveTimeFieldOfSources = async (
  client: ElasticsearchClient,
  { sourceNames, projectRouting }: TimeFieldLookup,
  logger: Logger
): Promise<string | undefined> => {
  if (!sourceNames.length) {
    return undefined;
  }
  if (sourceNames.length > MAX_SOURCES_TO_DESCRIBE) {
    logger.debug(
      `ES|QL timefield not resolved: the query has ${sourceNames.length} sources, more than the ${MAX_SOURCES_TO_DESCRIBE} that are asked`,
      { tags: ['esql', 'timefield', 'describe'] }
    );
    return undefined;
  }
  const results = await Promise.all(
    sourceNames.map((sourceName) =>
      describeHasTimeField({ client, sourceName, projectRouting, logger })
    )
  );
  return results.every(Boolean) ? ES_TIMESTAMP_FIELD_NAME : undefined;
};
