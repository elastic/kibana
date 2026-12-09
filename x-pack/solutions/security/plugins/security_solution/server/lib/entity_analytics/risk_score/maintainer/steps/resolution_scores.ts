/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pipe } from 'fp-ts/function';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import type { Entity } from '@kbn/entity-store/common';
import { ENGINE_METADATA_TYPE_FIELD } from '@kbn/entity-store/server';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import type { EntityType } from '../../../../../../common/entity_analytics/types';
import type { WatchlistObject } from '../../../../../../common/api/entity_analytics/watchlists/management/common.gen';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import { ALERT_ENTITY_ID } from '../../../../../../common/field_maps/field_names';
import {
  RESOLUTION_SCORE_ROW_COLUMNS,
  getResolutionPageScoreESQL,
} from '../../calculate_esql_risk_scores';
import { MAX_RESOLUTION_TARGETS_PER_PAGE, RISK_SCORING_REQUEST_TIMEOUT } from '../../constants';
import { summarizeEsqlPage } from '../instrumentation/esql_page_profile';
import type { PageStepTimings } from '../instrumentation/page_timing_types';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import { map } from '../utils/streams';
import type { ScopedLogger } from '../utils/with_log_context';
import { parseEsqlResolutionScoreRow } from './parse_esql_row';
import type { ParsedResolutionScore } from './parse_esql_row';
import type { RiskScoreModifierEntity } from './pipeline_types';
import { MAX_RESOLUTION_PAGE_MEMBERS } from './resolution_member_filter';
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

type AliasRead = Awaited<ReturnType<EntityUpdateClient['listEntityRiskInputs']>>;
type Alias = AliasRead['entities'][number];
type AliasQuery = Parameters<EntityUpdateClient['listEntityRiskInputs']>[0];

interface AliasRow {
  targetId: string;
  alias: Alias;
}

interface AliasCursor {
  rows: AliasRow[];
  searchAfter: SortResults | undefined;
  exhausted: boolean;
}

interface Scored {
  parsedScores: ParsedResolutionScore[];
  memberEntities: Map<string, RiskScoreModifierEntity>;
}

const RESOLVED_TO = 'entity.relationships.resolution.resolved_to';

const ZERO_SCORE: Omit<ParsedResolutionScore, 'resolution_target_id'> = {
  alert_count: 0,
  score: 0,
  normalized_score: 0,
  risk_inputs: [],
  related_entities: [],
};

export const ALL_ALIASES: QueryDslQueryContainer = { exists: { field: RESOLVED_TO } };

export function aliasesOf(targetIds: string[]): QueryDslQueryContainer {
  return { terms: { [RESOLVED_TO]: targetIds } };
}

export function resolutionScores(
  scoring: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer
): AsyncIterable<EntityRiskScoreRecord[]> {
  const { pageTimings, entityType, now, calculationRunId, watchlistConfigs } = scoring;
  const limit = Math.min(scoring.pageSize, MAX_RESOLUTION_TARGETS_PER_PAGE);
  return pipe(
    aliasPages(scoring, aliasFilter, limit),
    map(async (page) => {
      const scored = await scorePage(scoring, limit, page);
      return pageTimings.timeSync(['modifiers'], () =>
        applyResolutionModifiers({ ...scored, now, entityType, calculationRunId, watchlistConfigs })
      );
    })
  );
}

async function* aliasPages(
  scoring: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer,
  limit: number
): AsyncGenerator<AliasRow[]> {
  const { pageTimings, logger, abortSignal } = scoring;
  const read = aliasReader(scoring, aliasFilter, limit);
  let cursor: AliasCursor = { rows: [], searchAfter: undefined, exhausted: false };
  while (!cursor.exhausted || cursor.rows.length > 0) {
    if (abortSignal?.aborted) {
      logger.info('Resolution scoring aborted between pages');
      return;
    }
    pageTimings.startPage();
    const filled = await readUntilTwoTargets(read, cursor);
    if (filled.rows.length === 0) {
      pageTimings.dropPage();
      return;
    }
    const cut = filled.exhausted ? filled.rows.length : lastTargetStart(filled.rows);
    cursor = { ...filled, rows: filled.rows.slice(cut) };
    yield filled.rows.slice(0, cut);
  }
}

function aliasReader(
  { crudClient, pageTimings, entityType }: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer,
  limit: number
): (searchAfter: SortResults | undefined) => Promise<AliasRead> {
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

async function readUntilTwoTargets(
  read: (searchAfter: SortResults | undefined) => Promise<AliasRead>,
  cursor: AliasCursor
): Promise<AliasCursor> {
  if (cursor.exhausted || hasTwoTargets(cursor.rows)) {
    return cursor;
  }
  const result = await read(cursor.searchAfter);
  return readUntilTwoTargets(read, {
    rows: [...cursor.rows, ...result.entities.flatMap(aliasWithTarget)],
    searchAfter: result.nextSearchAfter,
    exhausted: result.nextSearchAfter === undefined,
  });
}

function hasTwoTargets(rows: AliasRow[]): boolean {
  return rows.length > 0 && rows[0].targetId !== rows[rows.length - 1].targetId;
}

function aliasWithTarget(alias: Alias): AliasRow[] {
  const targetId = alias.entity.relationships?.resolution?.resolved_to;
  return targetId === undefined ? [] : [{ targetId, alias }];
}

function lastTargetStart(rows: AliasRow[]): number {
  const lastTarget = rows[rows.length - 1].targetId;
  return rows.findIndex((row) => row.targetId === lastTarget);
}

async function scorePage(
  scoring: ResolutionScoring,
  limit: number,
  page: AliasRow[]
): Promise<Scored> {
  const targets = [...new Set(page.map(({ targetId }) => targetId))];
  const aliases = new Map(page.map(({ alias }) => [alias.entity.id, alias] as const));
  const query = getResolutionPageScoreESQL({
    entityType: scoring.entityType,
    first: targets[0],
    last: targets[targets.length - 1],
    sampleSize: scoring.sampleSize,
    pageSize: limit,
    alertsIndex: scoring.alertsIndex,
    entityStoreIndex: await scoring.crudClient.latestIndexName(),
  });
  const filter = { bool: { filter: [...scoring.alertFilters, memberFilter(targets, aliases)] } };
  const rows = await pageRows(scoring.esClient, scoring.pageTimings, { query, filter });
  return parsePage(rows, aliases, scoring.pageTimings, scoring.alertsIndex, scoring.sampleSize);
}

function memberFilter(targets: string[], aliases: Map<string, Alias>): QueryDslQueryContainer {
  const members = [...new Set([...targets, ...aliases.keys()])];
  if (members.length > MAX_RESOLUTION_PAGE_MEMBERS) {
    throw new Error(
      `Resolution page has ${members.length} members, more than the ${MAX_RESOLUTION_PAGE_MEMBERS} a terms query accepts`
    );
  }
  return { terms: { [ALERT_ENTITY_ID]: members } };
}

async function pageRows(
  esClient: ElasticsearchClient,
  pageTimings: PageStepTimings,
  request: { query: string; filter: QueryDslQueryContainer }
): Promise<unknown[][]> {
  const profile = pageTimings.shouldProfile();
  const startedAt = Date.now();
  const response = await pageTimings.time(
    ['esql'],
    () =>
      esClient.esql.query(
        { ...request, profile },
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

function parsePage(
  rows: unknown[][],
  aliases: Map<string, Alias>,
  pageTimings: PageStepTimings,
  alertsIndex: string,
  sampleSize: number
): Scored {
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

export async function zeroResolutionScores(
  scoring: ResolutionScoring,
  targetIds: string[]
): Promise<EntityRiskScoreRecord[]> {
  const { crudClient, pageTimings, entityType, now, calculationRunId, watchlistConfigs } = scoring;
  const targets = await previouslyScoredTargets(crudClient, targetIds);
  if (targets.size === 0) {
    return [];
  }
  const limit = Math.min(scoring.pageSize, MAX_RESOLUTION_TARGETS_PER_PAGE);
  const filter = aliasesOf([...targets.keys()]);
  const rows = (await Array.fromAsync(aliasPages(scoring, filter, limit))).flat();
  return pageTimings.timeSync(['modifiers'], () =>
    applyResolutionModifiers({
      parsedScores: [...new Set(rows.map(({ targetId }) => targetId))].map((targetId) => ({
        ...ZERO_SCORE,
        resolution_target_id: targetId,
      })),
      memberEntities: new Map<string, RiskScoreModifierEntity>([
        ...targets,
        ...rows.map(({ alias }) => [alias.entity.id, alias] as const),
      ]),
      now,
      entityType,
      calculationRunId,
      watchlistConfigs,
    })
  );
}

async function previouslyScoredTargets(
  client: EntityUpdateClient,
  targetIds: string[]
): Promise<Map<string, RiskScoreModifierEntity>> {
  const { entities } = await client.listEntities({
    filter: { terms: { 'entity.id': targetIds } },
    size: targetIds.length,
    source: [
      'entity.id',
      'entity.attributes.watchlists',
      RESOLVED_TO,
      'asset.criticality',
      'entity.relationships.resolution.risk.calculated_score_norm',
    ],
  });
  return new Map(entities.filter(hasResolutionScore).flatMap(targetEntry));
}

function hasResolutionScore(target: Entity): boolean {
  return typeof target.entity?.relationships?.resolution?.risk?.calculated_score_norm === 'number';
}

function targetEntry(target: Entity): Array<[string, RiskScoreModifierEntity]> {
  const entity = normalizeModifierEntity(target);
  return entity?.entity?.id ? [[entity.entity.id, entity]] : [];
}
