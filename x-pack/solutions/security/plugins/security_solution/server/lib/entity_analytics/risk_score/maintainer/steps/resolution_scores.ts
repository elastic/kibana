/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { flow, pipe } from 'fp-ts/function';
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
import {
  MAX_ENTITY_SEARCH_PAGE_SIZE,
  MAX_RESOLUTION_TARGETS_PER_PAGE,
  RISK_SCORING_REQUEST_TIMEOUT,
} from '../../constants';
import { summarizeEsqlPage } from '../instrumentation/esql_page_profile';
import type { PageStepTimings } from '../instrumentation/page_timing_types';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import { chunks, map } from '../utils/streams';
import type { ChunkRule } from '../utils/streams';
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
  entityType: EntityType;
  alertsIndex: string;
  alertFilters: QueryDslQueryContainer[];
  pageSize: number;
  sampleSize: number;
  now: string;
  calculationRunId: string;
  watchlistConfigs: Map<string, WatchlistObject>;
}

type Alias = Awaited<ReturnType<EntityUpdateClient['listEntityRiskInputs']>>['entities'][number];
type AliasQuery = Parameters<EntityUpdateClient['listEntityRiskInputs']>[0];

interface AliasRow {
  targetId: string;
  alias: Alias;
}

interface Group {
  targetId: string;
  aliases: Alias[];
}

interface Page {
  targets: string[];
  aliases: Map<string, Alias>;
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
  const { crudClient, pageTimings, entityType, now, calculationRunId, watchlistConfigs } = scoring;
  const limit = Math.min(scoring.pageSize, MAX_RESOLUTION_TARGETS_PER_PAGE);
  return pipe(
    readAliases(crudClient, pageTimings, entityType, aliasFilter),
    groups,
    pages(limit),
    map(async (page) =>
      applyResolutionModifiers({
        ...(await scorePage(scoring, limit, page)),
        now,
        entityType,
        calculationRunId,
        watchlistConfigs,
      })
    )
  );
}

async function* readAliases(
  client: EntityUpdateClient,
  pageTimings: PageStepTimings,
  entityType: EntityType,
  aliasFilter: QueryDslQueryContainer
): AsyncGenerator<AliasRow> {
  const query: AliasQuery = {
    filter: [{ term: { [ENGINE_METADATA_TYPE_FIELD]: entityType } }, aliasFilter],
    size: MAX_ENTITY_SEARCH_PAGE_SIZE,
    sort: [{ [RESOLVED_TO]: 'asc' }, { 'entity.id': 'asc' }],
  };
  let searchAfter: SortResults | undefined;
  do {
    const request = { ...query, searchAfter };
    const read = await pageTimings.time(['discovery'], () => client.listEntityRiskInputs(request));
    yield* read.entities.flatMap(aliasWithTarget);
    searchAfter = read.nextSearchAfter;
  } while (searchAfter !== undefined);
}

function aliasWithTarget(alias: Alias): AliasRow[] {
  const targetId = alias.entity.relationships?.resolution?.resolved_to;
  return targetId === undefined ? [] : [{ targetId, alias }];
}

const groups = flow(chunks(sameTarget()), map(toGroup));

function sameTarget(): ChunkRule<AliasRow, string> {
  return {
    start: (row) => row.targetId,
    fits: (targetId, row) => row.targetId === targetId,
    add: (targetId) => targetId,
  };
}

function toGroup(rows: AliasRow[]): Group {
  return { targetId: rows[0].targetId, aliases: rows.map(({ alias }) => alias) };
}

const pages = (limit: number) => flow(chunks(untilAliasCount(limit)), map(toPage));

function untilAliasCount(limit: number): ChunkRule<Group, number> {
  return {
    start: aliasCount,
    fits: (count) => count < limit,
    add: (count, group) => count + aliasCount(group),
  };
}

function aliasCount(group: Group): number {
  return group.aliases.length;
}

function toPage(pageGroups: Group[]): Page {
  return {
    targets: pageGroups.map(({ targetId }) => targetId),
    aliases: new Map(
      pageGroups.flatMap(({ aliases }) => aliases.map((alias) => [alias.entity.id, alias] as const))
    ),
  };
}

async function scorePage(scoring: ResolutionScoring, limit: number, page: Page): Promise<Scored> {
  scoring.pageTimings.startPage();
  const query = getResolutionPageScoreESQL({
    entityType: scoring.entityType,
    first: page.targets[0],
    last: page.targets[page.targets.length - 1],
    sampleSize: scoring.sampleSize,
    pageSize: limit,
    alertsIndex: scoring.alertsIndex,
    entityStoreIndex: await scoring.crudClient.latestIndexName(),
  });
  const filter = { bool: { filter: [...scoring.alertFilters, memberFilter(page)] } };
  const rows = await pageRows(scoring.esClient, scoring.pageTimings, { query, filter });
  return parsePage(
    rows,
    page.aliases,
    scoring.pageTimings,
    scoring.alertsIndex,
    scoring.sampleSize
  );
}

function memberFilter(page: Page): QueryDslQueryContainer {
  const members = [...new Set([...page.targets, ...page.aliases.keys()])];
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
  const targetGroups = await Array.fromAsync(
    pipe(readAliases(crudClient, pageTimings, entityType, aliasesOf([...targets.keys()])), groups)
  );
  return applyResolutionModifiers({
    parsedScores: targetGroups.map(({ targetId }) => ({
      ...ZERO_SCORE,
      resolution_target_id: targetId,
    })),
    memberEntities: new Map<string, RiskScoreModifierEntity>([
      ...targets,
      ...targetGroups.flatMap(({ aliases }) =>
        aliases.map((alias) => [alias.entity.id, alias] as const)
      ),
    ]),
    now,
    entityType,
    calculationRunId,
    watchlistConfigs,
  });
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
