/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CUSTOM_CONTENT_MAX_ESQL_QUERIES,
  ESQL_QUERIES_TOTAL_LENGTH_MESSAGE,
  fitsEsqlQueriesTotalLength,
  type CustomContentQueryChanges,
} from '@kbn/custom-content-common';

export interface GenerateDataQueryParams {
  description: string;
  index?: string;
  /** The query stored at this position, to modify. */
  storedQuery?: string;
  /** How many queries the panel will have. */
  queryCount: number;
}

export interface ResolveDataQueriesParams extends CustomContentQueryChanges {
  /** The queries the panel holds now, main query first. Empty for a new panel. */
  existingQueries: readonly string[];
  /** Generates a query from a description. */
  generate: (params: GenerateDataQueryParams) => Promise<string>;
}

export interface ResolvedDataQueries {
  /** The queries the panel should end up with, main query first. */
  queries: string[];
  /** Per position: false when the stored query is untouched, so it is not sampled again. */
  changed: boolean[];
  /** Whether the queries differ from the stored ones, in value or in number. */
  hasChanges: boolean;
  /** Positions of the stored queries that were removed; the queries after each moved up. */
  removed: number[];
  /** Stored queries that kept going but now sit at another position, which their readers must follow. */
  moved: Array<{ from: number; to: number }>;
}

/**
 * Decides which ES|QL queries a custom content panel ends up with. `removeAllQueries` leaves none.
 * Without it and without `dataQueries` the stored queries are kept. Otherwise the caller lists the
 * queries by the positions they have now: a data query with `esql` replaces the query at its
 * position, one with `description` (re)generates it, seeded with the stored query so the parts the
 * request does not change survive, one with `remove` drops it, and an empty one keeps it. A position
 * past the stored queries adds a query and needs `esql` or `description`. Stored queries the list
 * does not reach are kept.
 */
export const resolveDataQueries = async ({
  dataQueries,
  removeAllQueries,
  existingQueries,
  generate,
}: ResolveDataQueriesParams): Promise<ResolvedDataQueries> => {
  if (removeAllQueries) {
    return {
      queries: [],
      changed: [],
      hasChanges: existingQueries.length > 0,
      removed: existingQueries.map((_, position) => position),
      moved: [],
    };
  }
  if (!dataQueries) {
    return {
      queries: [...existingQueries],
      changed: existingQueries.map(() => false),
      hasChanges: false,
      removed: [],
      moved: [],
    };
  }

  const removed = dataQueries.flatMap((dataQuery, position) =>
    dataQuery.remove ? [position] : []
  );
  const missing = removed.find((position) => position >= existingQueries.length);
  if (missing !== undefined) {
    throw new Error(
      `Data query ${missing + 1} removes a query, but the panel has only ${
        existingQueries.length
      }. Positions refer to the panel's current queries.`
    );
  }

  const kept = Array.from(
    { length: Math.max(dataQueries.length, existingQueries.length) },
    (_, position) => position
  ).filter((position) => !removed.includes(position));
  if (kept.length > CUSTOM_CONTENT_MAX_ESQL_QUERIES) {
    throw new Error(
      `A panel holds at most ${CUSTOM_CONTENT_MAX_ESQL_QUERIES} queries, but this request leaves it with ${kept.length}.`
    );
  }

  // Fail before any generation is paid for when the queries the caller supplied are too long already.
  const fixedQueries = kept.map((position) =>
    dataQueries[position]?.esql?.trim()
      ? (dataQueries[position].esql ?? '')
      : (existingQueries[position] ?? '')
  );
  if (!fitsEsqlQueriesTotalLength(fixedQueries)) throw new Error(ESQL_QUERIES_TOTAL_LENGTH_MESSAGE);

  const queries = await Promise.all(
    kept.map(async (position): Promise<string> => {
      const existing = existingQueries[position];
      const dataQuery = dataQueries[position];
      if (dataQuery?.esql?.trim()) return dataQuery.esql;
      if (dataQuery?.description?.trim()) {
        return generate({
          description: dataQuery.description,
          index: dataQuery.index,
          storedQuery: existing || undefined,
          queryCount: kept.length,
        });
      }
      if (existing) return existing;
      throw new Error(
        `Data query ${
          position + 1
        } adds a new query, so it needs a \`description\` or an \`esql\` query.`
      );
    })
  );

  if (!fitsEsqlQueriesTotalLength(queries)) throw new Error(ESQL_QUERIES_TOTAL_LENGTH_MESSAGE);

  // Compared with the stored query each one came from, since a removal moves the later ones up.
  const changed = queries.map((query, index) => query !== existingQueries[kept[index]]);
  return {
    queries,
    changed,
    hasChanges:
      changed.some(Boolean) || removed.length > 0 || queries.length !== existingQueries.length,
    removed,
    moved: kept.flatMap((from, to) =>
      from !== to && from < existingQueries.length ? [{ from, to }] : []
    ),
  };
};
