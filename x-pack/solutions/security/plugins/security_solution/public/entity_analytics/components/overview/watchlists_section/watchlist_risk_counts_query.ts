/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RiskSeverity } from '../../../../../common/search_strategy';
import {
  RESOLUTION_RISK_LEVEL_FIELD,
  RESOLVED_TO_FIELD,
  RISK_LEVEL_FIELD,
  WATCHLISTS_FIELD,
} from '../../home/entities_grid/common';
import {
  ENTITY_TYPE_FILTER,
  SET_UNMAPPED_NULLIFY,
  buildLookupJoinClause,
  getEntityAlias,
} from '../../home/entities_grid/queries/esql_fragments';
import type { EsqlRunner } from '../../home/entities_grid/queries/types';

/** Members of each watchlist by risk level: watchlist id, then level, then count. */
export type WatchlistRiskCounts = Record<string, Record<string, number>>;

export interface WatchlistMembers {
  // Members of each watchlist by risk level: watchlist id, then level, then count. e.g. { 'watchlist1': { Critical: 10, High: 20, Medium: 30, Low: 40, Unknown: 50 } }
  byWatchlist: WatchlistRiskCounts;
  // Entities on at least one watchlist, each counted once, by risk level. e.g. { Critical: 10, High: 20, Medium: 30, Low: 40, Unknown: 50 }
  distinctByLevel: Record<string, number>;
}

/**
 * A pseudo watchlist every member is added to once, so counting it gives the entities on any
 * watchlist, each once however many lists it is on.
 */
const ANY_WATCHLIST = '__any_watchlist__';

/** A resolved entity's risk level is its group's, else its own: both are stored on its doc. */
const LEVEL_EVAL = `| EVAL level = COALESCE(${RESOLUTION_RISK_LEVEL_FIELD}, ${RISK_LEVEL_FIELD}, "${RiskSeverity.Unknown}")`;

/** Resolved entities (main entities) by their own watchlists */
const buildOwnWatchlistCountsQuery = (namespace: string): string[] => [
  SET_UNMAPPED_NULLIFY,
  `FROM ${getEntityAlias(namespace)}`,
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NULL AND ${WATCHLISTS_FIELD} IS NOT NULL`,
  LEVEL_EVAL,
  `| EVAL watchlist_ids = MV_APPEND(${WATCHLISTS_FIELD}::KEYWORD, "${ANY_WATCHLIST}")`,
  '| MV_EXPAND watchlist_ids',
  '| STATS n = COUNT(*) BY watchlist_id = watchlist_ids, level',
  '| LIMIT 10000',
];

/**
 * The watchlists a resolved entity gains from its aliases
 */
const buildGroupWatchlistCountsQuery = (
  namespace: string,
  concreteEntityIndexName: string
): string[] => [
  SET_UNMAPPED_NULLIFY,
  `FROM ${getEntityAlias(namespace)}`,
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NOT NULL AND ${WATCHLISTS_FIELD} IS NOT NULL`,
  `| STATS alias_watchlists = VALUES(${WATCHLISTS_FIELD}) BY group_key = ${RESOLVED_TO_FIELD}`,
  '| RENAME group_key AS `entity.id`',
  buildLookupJoinClause(concreteEntityIndexName),
  // Drops groups whose main entity doc is missing
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NULL`,
  LEVEL_EVAL,
  // A group whose main entity is on a watchlist is already in the pseudo watchlist (own query).
  `| EVAL alias_watchlists = CASE(${WATCHLISTS_FIELD} IS NULL, MV_APPEND(alias_watchlists, "${ANY_WATCHLIST}"), alias_watchlists)`,
  '| MV_EXPAND alias_watchlists',
  // Drop aliases that are on the same watchlists as their main entity
  `| WHERE NOT COALESCE(MV_CONTAINS(${WATCHLISTS_FIELD}, alias_watchlists), false)`,
  '| STATS n = COUNT(*) BY watchlist_id = alias_watchlists, level',
  '| LIMIT 10000',
];

const addRows = (
  counts: WatchlistRiskCounts,
  rows: ReadonlyArray<Record<string, unknown>>
): WatchlistRiskCounts => {
  for (const { watchlist_id: id, level, n } of rows) {
    if (typeof id === 'string' && typeof level === 'string') {
      counts[id] = { ...counts[id], [level]: (counts[id]?.[level] ?? 0) + Number(n) };
    }
  }
  return counts;
};

export const fetchWatchlistRiskCounts = async (
  { namespace, concreteEntityIndexName }: { namespace: string; concreteEntityIndexName: string },
  runQuery: EsqlRunner
): Promise<WatchlistMembers> => {
  const [own, fromAliases] = await Promise.all([
    runQuery(buildOwnWatchlistCountsQuery(namespace)),
    runQuery(buildGroupWatchlistCountsQuery(namespace, concreteEntityIndexName)),
  ]);
  const { [ANY_WATCHLIST]: distinctByLevel = {}, ...byWatchlist } = addRows(
    addRows({}, own),
    fromAliases
  );
  return { byWatchlist, distinctByLevel };
};
