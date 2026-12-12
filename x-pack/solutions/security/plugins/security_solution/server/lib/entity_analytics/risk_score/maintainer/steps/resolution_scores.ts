/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pipe } from 'fp-ts/function';
import { flatMap, map, uniq } from 'lodash/fp';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import { ENGINE_METADATA_TYPE_FIELD } from '@kbn/entity-store/server';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import type { EntityType } from '../../../../../../common/entity_analytics/types';
import type { WatchlistObject } from '../../../../../../common/api/entity_analytics/watchlists/management/common.gen';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import {
  RESOLUTION_SCORE_ROW_COLUMNS,
  getResolutionPageScoreESQL,
} from '../../calculate_esql_risk_scores';
import { MAX_RESOLUTION_TARGETS_PER_PAGE, RISK_SCORING_REQUEST_TIMEOUT } from '../../constants';
import { summarizeEsqlPage } from '../instrumentation/esql_page_profile';
import type { PageStepTimings } from '../instrumentation/page_timing_types';
import type { ScopedLogger } from '../utils/with_log_context';
import { parseEsqlResolutionScoreRow } from './parse_esql_row';
import type { ParsedResolutionScore } from './parse_esql_row';
import type { ResolutionCounts, RiskScoreModifierEntity } from './pipeline_types';
import {
  MAX_RESOLUTION_PAGE_MEMBERS,
  getResolutionPageMemberFilter,
} from './resolution_member_filter';
import { applyResolutionModifiers } from './score_resolution_entities';
import { readStoreJoin } from './store_join';

export interface ResolutionScoring {
  esClient: ElasticsearchClient;
  crudClient: EntityUpdateClient;
  pageTimings: PageStepTimings;
  logger: ScopedLogger;
  abortSignal?: AbortSignal;
  entityType: EntityType;
  alertsIndex: string;
  alertFilters: QueryDslQueryContainer[];
  pageSize: number;
  sampleSize: number;
  now: string;
  calculationRunId: string;
  watchlistConfigs: Map<string, WatchlistObject>;
}

type AliasFetch = Awaited<ReturnType<EntityUpdateClient['listEntityRiskInputs']>>;
type Alias = AliasFetch['entities'][number];
type AliasQuery = Parameters<EntityUpdateClient['listEntityRiskInputs']>[0];

interface AliasRow {
  targetId: string;
  alias: Alias;
}

interface MemberFetchCursor {
  rows: AliasRow[];
  searchAfter: SortResults | undefined;
  storeDone: boolean;
}

interface Scored extends ResolutionCounts {
  parsedScores: ParsedResolutionScore[];
  memberEntities: Map<string, RiskScoreModifierEntity>;
}

export interface ResolutionScorePage extends ResolutionCounts {
  scores: EntityRiskScoreRecord[];
}

export const RESOLVED_TO = 'entity.relationships.resolution.resolved_to';

export const ALL_ALIASES: QueryDslQueryContainer = { exists: { field: RESOLVED_TO } };

export function aliasesOf(targetIds: string[]): QueryDslQueryContainer {
  return { terms: { [RESOLVED_TO]: targetIds } };
}

export async function* calculateResolutionGroupScores(
  scoring: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer
): AsyncGenerator<ResolutionScorePage> {
  const { pageTimings, entityType, now, calculationRunId, watchlistConfigs } = scoring;
  const limit = resolutionPageLimit(scoring.pageSize);
  for await (const page of resolutionPages(scoring, aliasFilter, limit)) {
    const scored = await scorePage(scoring, limit, page);
    yield {
      scores: applyResolutionModifiers({
        ...scored,
        now,
        entityType,
        calculationRunId,
        watchlistConfigs,
        pageTimings,
      }),
      resolutionTargetsCount: scored.resolutionTargetsCount,
      resolutionAliasesCount: scored.resolutionAliasesCount,
    };
  }
}

export function resolutionPageLimit(pageSize: number): number {
  return Math.min(pageSize, MAX_RESOLUTION_TARGETS_PER_PAGE);
}

/**
 * Yields the alias rows of one page at a time. A page holds whole resolution groups, because the
 * score of a target needs all its aliases and a split group would be scored twice, each time from
 * part of its aliases. The last group of a fetch may continue in the next fetch, so it waits for
 * the next page.
 */
export async function* resolutionPages(
  scoring: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer,
  limit: number
): AsyncGenerator<AliasRow[]> {
  const { pageTimings, logger, abortSignal } = scoring;
  const fetchNextAliases = makeFetchNextAliases(scoring, aliasFilter, limit);
  let cursor: MemberFetchCursor = { rows: [], searchAfter: undefined, storeDone: false };
  while (!cursor.storeDone || cursor.rows.length > 0) {
    if (abortSignal?.aborted) {
      logger.info('Resolution scoring aborted between pages');
      return;
    }
    pageTimings.startPage();
    const fetched = await fetchUntilFullGroup(fetchNextAliases, cursor);
    if (fetched.rows.length === 0) {
      pageTimings.dropPage();
      return;
    }
    const { page, partialGroup } = fetched.storeDone
      ? { page: fetched.rows, partialGroup: [] }
      : splitOffPartialGroup(fetched.rows);
    cursor = { ...fetched, rows: partialGroup };
    yield page;
  }
}

function makeFetchNextAliases(
  { crudClient, pageTimings, entityType }: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer,
  limit: number
): (searchAfter: SortResults | undefined) => Promise<AliasFetch> {
  const query: AliasQuery = {
    filter: [{ term: { [ENGINE_METADATA_TYPE_FIELD]: entityType } }, aliasFilter],
    size: limit,
    sort: [{ [RESOLVED_TO]: 'asc' }, { 'entity.id': 'asc' }],
  };
  return (searchAfter) =>
    pageTimings.time(
      ['discovery'],
      () => crudClient.listEntityRiskInputs({ ...query, searchAfter }),
      (result) => result.took
    );
}

async function fetchUntilFullGroup(
  fetchNextAliases: (searchAfter: SortResults | undefined) => Promise<AliasFetch>,
  cursor: MemberFetchCursor
): Promise<MemberFetchCursor> {
  if (cursor.storeDone || hasFullGroup(cursor.rows)) {
    return cursor;
  }
  const batch = await fetchNextAliases(cursor.searchAfter);
  return fetchUntilFullGroup(fetchNextAliases, {
    rows: [...cursor.rows, ...batch.entities.flatMap(aliasWithTarget)],
    searchAfter: batch.nextSearchAfter,
    storeDone: !batch.nextSearchAfter,
  });
}

function hasFullGroup(rows: AliasRow[]): boolean {
  return rows.length > 0 && rows[0].targetId !== rows[rows.length - 1].targetId;
}

function aliasWithTarget(alias: Alias): AliasRow[] {
  const targetId = alias.entity.relationships?.resolution?.resolved_to;
  return targetId === undefined ? [] : [{ targetId, alias }];
}

function splitOffPartialGroup(rows: AliasRow[]): { page: AliasRow[]; partialGroup: AliasRow[] } {
  const partialGroupTarget = rows[rows.length - 1].targetId;
  const partialGroupStart = rows.findIndex((row) => row.targetId === partialGroupTarget);
  return { page: rows.slice(0, partialGroupStart), partialGroup: rows.slice(partialGroupStart) };
}

async function scorePage(
  scoring: ResolutionScoring,
  limit: number,
  page: AliasRow[]
): Promise<Scored> {
  const targets = pipe(
    page,
    map(({ targetId }) => targetId),
    uniq
  );
  const members = pipe(
    page,
    flatMap(({ targetId, alias }) => [targetId, alias.entity.id]),
    uniq
  );
  const rows = await runScoringQuery(scoring, limit, targets, members);
  const aliases = new Map(page.map(({ alias }) => [alias.entity.id, alias] as const));
  return {
    ...parsePage(rows, aliases, scoring.pageTimings, scoring.alertsIndex, scoring.sampleSize),
    resolutionTargetsCount: targets.length,
    resolutionAliasesCount: aliases.size,
  };
}

async function runScoringQuery(
  scoring: ResolutionScoring,
  limit: number,
  targets: string[],
  members: string[]
): Promise<unknown[][]> {
  const { esClient, pageTimings } = scoring;
  const query = getResolutionPageScoreESQL({
    entityType: scoring.entityType,
    first: targets[0],
    last: targets[targets.length - 1],
    sampleSize: scoring.sampleSize,
    pageSize: limit,
    alertsIndex: scoring.alertsIndex,
    entityStoreIndex: await scoring.crudClient.latestIndexName(),
  });
  const filter = {
    bool: { filter: [...scoring.alertFilters, memberFilter(scoring.entityType, members)] },
  };
  const profile = pageTimings.shouldProfile();
  const startedAt = Date.now();
  const response = await pageTimings.time(
    ['esql'],
    () =>
      esClient.esql.query(
        { query, filter, profile },
        { requestTimeout: RISK_SCORING_REQUEST_TIMEOUT }
      ),
    (result) => result.took
  );
  if (profile) {
    pageTimings.recordProfile(summarizeEsqlPage(response, Date.now() - startedAt));
  }
  const rows = response.values ?? [];
  pageTimings.count('esqlRows', rows.length);
  pageTimings.count('partialResponses', Number(response.is_partial === true));
  return rows;
}

function memberFilter(entityType: EntityType, members: string[]): QueryDslQueryContainer {
  const filter = getResolutionPageMemberFilter(entityType, members);
  if (filter === undefined) {
    throw new Error(
      `Resolution page has ${members.length} members, but a terms query accepts 1 to ${MAX_RESOLUTION_PAGE_MEMBERS}`
    );
  }
  return filter;
}

function parsePage(
  rows: unknown[][],
  aliases: Map<string, Alias>,
  pageTimings: PageStepTimings,
  alertsIndex: string,
  sampleSize: number
): Pick<Scored, 'parsedScores' | 'memberEntities'> {
  const { parsedScores, targets } = pageTimings.timeSync(['parse'], () => ({
    parsedScores: rows.map(parseEsqlResolutionScoreRow(alertsIndex, sampleSize)),
    targets: readStoreJoin(rows, RESOLUTION_SCORE_ROW_COLUMNS),
  }));
  pageTimings.count('targetsMissingFromStore', parsedScores.length - targets.size);
  return {
    parsedScores,
    memberEntities: new Map<string, RiskScoreModifierEntity>([...targets, ...aliases]),
  };
}
