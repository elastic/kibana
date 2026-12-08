/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  EsqlEsqlResult,
  QueryDslQueryContainer,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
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

type PageSearch = Pick<
  ResolutionScoring,
  | 'esClient'
  | 'crudClient'
  | 'pageTimings'
  | 'entityType'
  | 'alertsIndex'
  | 'alertFilters'
  | 'sampleSize'
>;
type ModifierContext = Pick<
  ResolutionScoring,
  'now' | 'entityType' | 'calculationRunId' | 'watchlistConfigs'
>;
type ZeroScoring = ModifierContext & Pick<ResolutionScoring, 'crudClient' | 'pageTimings'>;

type Entity = Awaited<ReturnType<EntityUpdateClient['listEntityRiskInputs']>>['entities'][number];
type StoreEntity = Awaited<ReturnType<EntityUpdateClient['listEntities']>>['entities'][number];
type AliasQuery = Parameters<EntityUpdateClient['listEntityRiskInputs']>[0];

interface AliasRow {
  targetId: string;
  alias: Entity;
}

interface Group {
  targetId: string;
  aliases: Entity[];
}

interface Page {
  targets: string[];
  aliases: Map<string, Entity>;
}

interface Scored {
  scores: ParsedResolutionScore[];
  entities: Map<string, RiskScoreModifierEntity>;
}

const RESOLVED_TO = 'entity.relationships.resolution.resolved_to';

export function allAliases(): QueryDslQueryContainer {
  return { exists: { field: RESOLVED_TO } };
}

export function aliasesOf(targetIds: string[]): QueryDslQueryContainer {
  return { terms: { [RESOLVED_TO]: targetIds } };
}

export function resolutionScores(
  scoring: ResolutionScoring,
  aliasFilter: QueryDslQueryContainer
): AsyncIterable<EntityRiskScoreRecord[]> {
  const limit = Math.min(scoring.pageSize, MAX_RESOLUTION_TARGETS_PER_PAGE);
  const rows = aliasRows(scoring.crudClient, scoring.pageTimings, scoring.entityType, aliasFilter);
  return map(pages(groups(rows), limit), async (page) =>
    withModifiers(scoring, await scorePage(scoring, limit, page))
  );
}

async function* aliasRows(
  client: EntityUpdateClient,
  pageTimings: PageStepTimings,
  entityType: EntityType,
  aliasFilter: QueryDslQueryContainer
): AsyncGenerator<AliasRow> {
  const query = aliasQuery(entityType, aliasFilter);
  let searchAfter: SortResults | undefined;
  do {
    const request = { ...query, searchAfter };
    const read = await pageTimings.time(['discovery'], () => client.listEntityRiskInputs(request));
    yield* read.entities.flatMap(aliasRow);
    searchAfter = read.nextSearchAfter;
  } while (searchAfter !== undefined);
}

function aliasQuery(entityType: EntityType, aliasFilter: QueryDslQueryContainer): AliasQuery {
  return {
    filter: [{ term: { [ENGINE_METADATA_TYPE_FIELD]: entityType } }, aliasFilter],
    size: MAX_ENTITY_SEARCH_PAGE_SIZE,
    sort: [{ [RESOLVED_TO]: 'asc' }, { 'entity.id': 'asc' }],
  };
}

function aliasRow(alias: Entity): AliasRow[] {
  const targetId = alias.entity.relationships?.resolution?.resolved_to;
  return targetId === undefined ? [] : [{ targetId, alias }];
}

function groups(rows: AsyncIterable<AliasRow>): AsyncIterable<Group> {
  return map(chunks(rows, sameTarget()), toGroup);
}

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

function pages(source: AsyncIterable<Group>, limit: number): AsyncIterable<Page> {
  return map(chunks(source, untilAliasCount(limit)), toPage);
}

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
    aliases: new Map(pageGroups.flatMap(({ aliases }) => aliases.map(aliasEntry))),
  };
}

function aliasEntry(alias: Entity): [string, Entity] {
  return [alias.entity.id, alias];
}

async function scorePage(search: PageSearch, limit: number, page: Page): Promise<Scored> {
  search.pageTimings.startPage();
  const query = getResolutionPageScoreESQL({
    entityType: search.entityType,
    first: page.targets[0],
    last: page.targets[page.targets.length - 1],
    sampleSize: search.sampleSize,
    pageSize: limit,
    alertsIndex: search.alertsIndex,
    entityStoreIndex: await search.crudClient.latestIndexName(),
  });
  const filter = { bool: { filter: [...search.alertFilters, memberFilter(page)] } };
  const rows = await pageRows(search.esClient, search.pageTimings, { query, filter });
  return parsePage(search, rows, page.aliases);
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
  const response = await timedQuery(esClient, pageTimings, { ...request, profile });
  if (profile) {
    pageTimings.recordProfile(summarizeEsqlPage(response, Date.now() - startedAt));
  }
  return countedRows(pageTimings, response);
}

function timedQuery(
  esClient: ElasticsearchClient,
  pageTimings: PageStepTimings,
  request: { query: string; filter: QueryDslQueryContainer; profile: boolean }
): Promise<EsqlEsqlResult> {
  return pageTimings.time(
    ['esql'],
    () => esClient.esql.query(request, { requestTimeout: RISK_SCORING_REQUEST_TIMEOUT }),
    (result) => result.took
  );
}

function countedRows(pageTimings: PageStepTimings, response: EsqlEsqlResult): unknown[][] {
  const rows = response.values ?? [];
  pageTimings.count('esqlRows', rows.length);
  pageTimings.count('partialResponses', Number(response.is_partial === true));
  return rows;
}

function parsePage(
  search: Pick<PageSearch, 'pageTimings' | 'alertsIndex' | 'sampleSize'>,
  rows: unknown[][],
  aliases: Map<string, Entity>
): Scored {
  const { scores, targets } = search.pageTimings.timeSync(['parse'], () => ({
    scores: rows.map(parseEsqlResolutionScoreRow(search.alertsIndex, search.sampleSize)),
    targets: readStoreJoin(rows, RESOLUTION_SCORE_ROW_COLUMNS),
  }));
  search.pageTimings.count('targetsMissingFromStore', scores.length - targets.size);
  return { scores, entities: new Map<string, RiskScoreModifierEntity>([...targets, ...aliases]) };
}

function withModifiers(context: ModifierContext, scored: Scored): EntityRiskScoreRecord[] {
  return applyResolutionModifiers({
    parsedScores: scored.scores,
    memberEntities: scored.entities,
    now: context.now,
    entityType: context.entityType,
    calculationRunId: context.calculationRunId,
    watchlistConfigs: context.watchlistConfigs,
  });
}

export async function zeroResolutionScores(
  scoring: ZeroScoring,
  targetIds: string[]
): Promise<EntityRiskScoreRecord[]> {
  const targets = await scoredTargets(scoring.crudClient, targetIds);
  const filter = aliasesOf([...targets.keys()]);
  const rows = aliasRows(scoring.crudClient, scoring.pageTimings, scoring.entityType, filter);
  return withModifiers(scoring, zeroScored(targets, await Array.fromAsync(groups(rows))));
}

async function scoredTargets(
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

function hasResolutionScore(target: StoreEntity): boolean {
  return typeof target.entity?.relationships?.resolution?.risk?.calculated_score_norm === 'number';
}

function targetEntry(target: StoreEntity): Array<[string, RiskScoreModifierEntity]> {
  const entity = normalizeModifierEntity(target);
  return entity?.entity?.id ? [[entity.entity.id, entity]] : [];
}

function zeroScored(targets: Map<string, RiskScoreModifierEntity>, targetGroups: Group[]): Scored {
  return {
    scores: targetGroups.map(({ targetId }) => zeroScore(targetId)),
    entities: new Map<string, RiskScoreModifierEntity>([
      ...targets,
      ...targetGroups.flatMap(({ aliases }) => aliases.map(aliasEntry)),
    ]),
  };
}

function zeroScore(targetId: string): ParsedResolutionScore {
  return {
    resolution_target_id: targetId,
    alert_count: 0,
    score: 0,
    normalized_score: 0,
    risk_inputs: [],
    related_entities: [],
  };
}
