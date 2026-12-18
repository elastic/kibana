/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerSortShorthand } from '@elastic/esql';
import type { Logger } from '@kbn/core/server';
import {
  type Feature,
  type KnowledgeIndicator,
  type KnowledgeIndicatorVisualization,
  type QueryLink,
  type VisualizationLink,
  type SignificantEventsTuningConfig,
  type StreamQuery,
  DEFAULT_SIGNIFICANT_EVENTS_TUNING_CONFIG,
} from '@kbn/significant-events-schema';
import type { SearchMode } from '../../../../common/queries';
import { KI_TYPE_VISUALIZATION, type KnowledgeIndicatorType } from '../fields';
import {
  type KIBulkOperation,
  type KnowledgeIndicatorClientDeps,
  type KnowledgeIndicatorDataStreamClient,
  type RuleUnbackedFilter,
} from './types';
import { bulkCountsWithInferenceFallback } from './bulk_with_inference_fallback';
import { RevisionReader } from './revision_reader';
import { IndicatorWriter } from './indicator_writer';
import { IndicatorReader, type TopologyFeaturePageCursor } from './indicator_reader';
import { IndicatorSearcher } from './indicator_searcher';
import { QueryRuleOrchestrator, type PromoteQueriesResult } from './query_rule_orchestrator';
import { computeExpiresAt } from './serializers';
import type { SignificantEventsAlertingContext } from '../../significant_events/alerting/significant_events_alerting_context';

export type {
  KIBulkOperation,
  KnowledgeIndicatorClientDeps,
  KnowledgeIndicatorDataStreamClient,
  RuleUnbackedFilter,
};

/**
 * Space-scoped access to knowledge indicators keyed by Nightshift source id.
 *
 * A source id identifies the unit of data a KI describes. Callers pass a
 * Nightshift source id. Route paths name it `{sourceId}`. The server
 * stamps the id on every revision; it is never part of a write payload.
 *
 * Every read filters on the space the client was built for and every write is
 * stamped with it; callers never see documents from another space.
 */
export class KnowledgeIndicatorClient {
  private readonly writer: IndicatorWriter;
  private readonly reader: IndicatorReader;
  private readonly searcher: IndicatorSearcher;
  private readonly orchestrator: QueryRuleOrchestrator;
  private readonly ttlDays: number;
  private readonly logger: Logger;
  private readonly withSourceWrite: NonNullable<KnowledgeIndicatorClientDeps['withSourceWrite']>;

  constructor(
    deps: KnowledgeIndicatorClientDeps,
    isSignificantEventsEnabled: boolean,
    alertingContext: SignificantEventsAlertingContext,
    config: Pick<
      SignificantEventsTuningConfig,
      'semantic_min_score' | 'rrf_rank_constant' | 'feature_ttl_days'
    > = DEFAULT_SIGNIFICANT_EVENTS_TUNING_CONFIG
  ) {
    this.withSourceWrite = deps.withSourceWrite ?? ((_sourceId, run) => run());
    this.logger = deps.logger;
    const revisionReader = new RevisionReader(deps.esClient, deps.logger, deps.space);
    this.ttlDays = config.feature_ttl_days;
    this.writer = new IndicatorWriter(
      deps.dataStreamClient,
      deps.logger,
      revisionReader,
      config.feature_ttl_days,
      deps.space,
      deps.onWrite
    );
    this.reader = new IndicatorReader(revisionReader);
    this.searcher = new IndicatorSearcher(
      deps.esClient,
      deps.logger,
      config,
      revisionReader,
      deps.space,
      deps.searchEmbeddingModelResolver
    );
    this.orchestrator = new QueryRuleOrchestrator(
      alertingContext.rulesClient,
      deps.logger,
      isSignificantEventsEnabled,
      this.writer,
      this.reader,
      deps.space
    );
  }

  bulk(sourceId: string, operations: KIBulkOperation[]) {
    // Deleting or excluding must keep working on a disabled source; the guard exists to stop
    // a stale onboarding run from adding knowledge back, and those runs only index.
    const removesOnly = operations.every(
      (operation) => 'delete' in operation || 'exclude' in operation
    );
    // The lease is taken per attempt, so the inference backoff between attempts runs with it
    // released. Held across the backoff it outlives the few seconds any other writer waits.
    return bulkCountsWithInferenceFallback(
      this.logger,
      ({ includeEmbedding }) =>
        this.withSourceWrite(
          sourceId,
          () => this.writer.bulkAttempt(sourceId, operations, { includeEmbedding }),
          { allowDisabled: removesOnly }
        ),
      { applied: 0, skipped: 0 }
    );
  }

  getDefaultExpiresAt(): string {
    return computeExpiresAt(new Date().toISOString(), this.ttlDays);
  }

  countKnowledgeIndicators(type: KnowledgeIndicatorType): Promise<number> {
    return this.reader.countKnowledgeIndicators(type);
  }

  countFeatures(sourceIds: string[]): Promise<number> {
    return this.reader.countFeatures(sourceIds);
  }

  countEntities(sourceIds: string[]): Promise<number> {
    return this.reader.countEntities(sourceIds);
  }

  countUnbackedQueries(sourceIds: string[]): Promise<number> {
    return this.reader.countUnbackedQueries(sourceIds);
  }

  countRuleBackedQueries(sourceIds: string[]): Promise<number> {
    return this.reader.countRuleBackedQueries(sourceIds);
  }

  keepAlivePersistentIndicators(
    sourceId: string,
    options: { lastRefreshedBefore: string }
  ): Promise<{ refreshed: number }> {
    return this.withSourceWrite(
      sourceId,
      () => this.writer.keepAlivePersistent(sourceId, options),
      { waitForLease: false }
    );
  }

  deleteIndicators(sourceId: string) {
    return this.writer.deleteIndicators(sourceId);
  }

  getFeatures(
    sources: string | string[],
    options?: {
      type?: string[];
      excludedType?: string[];
      id?: string[];
      featureIds?: string[];
      minConfidence?: number;
      limit?: number;
      includeExcluded?: boolean;
      includeExpired?: boolean;
      sort?: ComposerSortShorthand[];
    }
  ): Promise<{ hits: Feature[] }> {
    return this.reader.getFeatures(sources, options);
  }

  getTopologyFeaturesPage(options: {
    sourceIds: string[];
    featureTypes: string[];
    asOf: string;
    after?: TopologyFeaturePageCursor;
    size: number;
  }): Promise<{ hits: Feature[]; nextCursor?: TopologyFeaturePageCursor }> {
    return this.reader.getTopologyFeaturesPage(options);
  }

  getExcludedFeatures(sourceId: string): Promise<{ hits: Feature[] }> {
    return this.reader.getExcludedFeatures(sourceId);
  }

  getFeature(sourceId: string, id: string): Promise<Feature> {
    return this.reader.getFeature(sourceId, id);
  }

  getLatestRevisionTimestamp(
    sourceId: string,
    options?: { types?: string[] }
  ): Promise<{ '@timestamp': string } | null> {
    return this.reader.getLatestRevisionTimestamp(sourceId, options);
  }

  getQueryLinks(
    sourceIds: string[],
    filters?: {
      ruleUnbacked?: RuleUnbackedFilter;
      queryIds?: string[];
      queryTypes?: string[];
      ruleIds?: string[];
      minSeverityScore?: number;
      includeExpired?: boolean;
    }
  ): Promise<QueryLink[]> {
    return this.reader.getQueryLinks(sourceIds, filters);
  }

  getVisualizationLinks(
    sourceIds: string[],
    filters?: { visualizationIds?: string[]; includeExpired?: boolean }
  ): Promise<VisualizationLink[]> {
    return this.reader.getVisualizationLinks(sourceIds, filters);
  }

  /**
   * Makes `visualizations` the source's whole set of visualization KIs: writes each one and deletes
   * the stored ones whose id is not in the set. Expired ones count as stored, so they go too.
   */
  async replaceSourceVisualizations(
    sourceId: string,
    visualizations: KnowledgeIndicatorVisualization[]
  ): Promise<{ applied: number; skipped: number }> {
    const current = await this.getVisualizationLinks([sourceId], { includeExpired: true });
    const nextIds = new Set(visualizations.map(({ id }) => id));
    const operations: KIBulkOperation[] = [
      ...visualizations.map((visualization) => ({ index: { visualization } })),
      ...current
        .filter(({ visualization }) => !nextIds.has(visualization.id))
        .map(({ visualization }) => ({
          delete: { type: KI_TYPE_VISUALIZATION, id: visualization.id },
        })),
    ];
    if (operations.length === 0) {
      return { applied: 0, skipped: 0 };
    }
    return this.bulk(sourceId, operations);
  }

  getSourceToQueryLinksMap(
    sourceIds: string[],
    options?: { includeExpired?: boolean }
  ): Promise<Record<string, QueryLink[]>> {
    return this.reader.getSourceToQueryLinksMap(sourceIds, options);
  }

  bulkGetQueriesByIds(
    sourceId: string,
    ids: string[],
    options?: { includeExpired?: boolean }
  ): Promise<QueryLink[]> {
    return this.reader.bulkGetQueriesByIds(sourceId, ids, options);
  }

  getPromotableUnbackedQueries(filters?: { minSeverityScore?: number }): Promise<QueryLink[]> {
    return this.reader.getPromotableUnbackedQueries(filters);
  }

  getRuleBackedQueryLinks(): Promise<QueryLink[]> {
    return this.reader.getRuleBackedQueryLinks();
  }

  findFeaturesByIds(ids: string[]): Promise<Array<{ id: string; source_id: string }>> {
    return this.reader.findFeaturesByIds(ids);
  }

  getSourceIdsWithKnowledgeIndicators(): Promise<string[]> {
    return this.reader.getSourceIdsWithKnowledgeIndicators();
  }

  /**
   * Sources the sync sweep must reconcile: those with active knowledge
   * indicators unioned with those that still have Nightshift-owned rules. The KI
   * set alone misses sources whose rules outlived all of their KIs — the very
   * orphan-rule case the sweep exists to catch.
   */
  async getSourceIdsToReconcile(): Promise<string[]> {
    const [withIndicators, withOwnedRules] = await Promise.all([
      this.reader.getSourceIdsWithKnowledgeIndicators(),
      this.orchestrator.findSourceIdsWithOwnedRules(),
    ]);
    return [...new Set([...withIndicators, ...withOwnedRules])];
  }

  /** Source ids that still have a Nightshift-owned rule. One tag-prefix lookup. */
  findSourceIdsWithOwnedRules(): Promise<string[]> {
    return this.orchestrator.findSourceIdsWithOwnedRules();
  }

  /** The given source ids that own at least one rule whose enabled flag is `enabled`. */
  findSourceIdsWithRulesInState(sourceIds: readonly string[], enabled: boolean): Promise<string[]> {
    return this.orchestrator.findSourceIdsWithRulesInState(sourceIds, enabled);
  }

  findOwnedRuleIds(sourceId: string): Promise<string[]> {
    return this.orchestrator.findOwnedRuleIds(sourceId);
  }

  findIndicators(
    sources: string | string[],
    query: string,
    options?: {
      types?: KnowledgeIndicatorType[];
      searchMode?: SearchMode;
      limit?: number;
      includeExcluded?: boolean;
      featureTypes?: string[];
      featureIds?: string[];
      queryTypes?: string[];
      queryIds?: string[];
      ruleIds?: string[];
      ruleUnbacked?: RuleUnbackedFilter;
    }
  ): Promise<{ hits: KnowledgeIndicator[] }> {
    return this.searcher.findIndicators(sources, query, options);
  }

  findFeatures(
    sources: string | string[],
    query: string,
    options?: {
      searchMode?: SearchMode;
      limit?: number;
      includeExcluded?: boolean;
      featureTypes?: string[];
      featureIds?: string[];
    }
  ): Promise<{ hits: Feature[] }> {
    return this.searcher.findFeatures(sources, query, options);
  }

  findFeaturesAcrossSources(
    sourceIds: string[],
    query: string,
    options: { featureType: string; searchMode?: SearchMode; limit?: number }
  ): Promise<{ hits: Feature[] }> {
    return this.searcher.findFeaturesAcrossSources(sourceIds, query, options);
  }

  getFeatureSourcesBySlug(
    sourceIds: string[],
    featureType: string,
    slugs: string[]
  ): Promise<Map<string, string[]>> {
    return this.reader.getFeatureSourcesBySlug(sourceIds, featureType, slugs);
  }

  findQueries(
    sources: string | string[],
    query: string,
    filters?: {
      ruleUnbacked?: RuleUnbackedFilter;
      queryTypes?: string[];
      queryIds?: string[];
      ruleIds?: string[];
    },
    searchMode?: SearchMode
  ): Promise<QueryLink[]> {
    return this.searcher.findQueries(sources, query, filters, searchMode);
  }

  syncQueries(
    sourceId: string,
    queries: StreamQuery[],
    options?: { currentLinks?: QueryLink[] }
  ): Promise<void> {
    return this.withSourceWrite(sourceId, () =>
      this.orchestrator.syncQueries(sourceId, queries, options)
    );
  }

  async replaceSourceQueries(
    sourceId: string,
    getNextQueries: (currentLinks: QueryLink[]) => StreamQuery[]
  ): Promise<void> {
    await this.withSourceWrite(sourceId, async () => {
      const { [sourceId]: currentLinks } = await this.getSourceToQueryLinksMap([sourceId]);
      await this.orchestrator.syncQueries(sourceId, getNextQueries(currentLinks), { currentLinks });
    });
  }

  upsertQuery(sourceId: string, query: StreamQuery): Promise<void> {
    return this.withSourceWrite(sourceId, () => this.orchestrator.upsertQuery(sourceId, query));
  }

  deleteQuery(sourceId: string, queryId: string): Promise<void> {
    return this.orchestrator.deleteQuery(sourceId, queryId);
  }

  deleteQueries(sourceId: string, queryIds: string[]): Promise<{ deleted: number }> {
    return this.orchestrator.deleteQueries(sourceId, queryIds);
  }

  deleteAllQueries(sourceId: string): Promise<void> {
    return this.orchestrator.deleteAllQueries(sourceId);
  }

  setSourceRulesEnabled(sourceId: string, enabled: boolean): Promise<void> {
    return this.orchestrator.setSourceRulesEnabled(sourceId, enabled);
  }

  deleteOwnedRules(sourceId: string): Promise<void> {
    return this.orchestrator.deleteOwnedRules(sourceId);
  }

  promoteQueries(sourceId: string, queryIds: string[]): Promise<PromoteQueriesResult> {
    return this.withSourceWrite(sourceId, () =>
      this.orchestrator.promoteQueries(sourceId, queryIds)
    );
  }

  promoteUnbackedQueries(args: {
    queryIds?: string[];
    minSeverityScore?: number;
    sourceIds: string[];
  }): Promise<PromoteQueriesResult> {
    return this.orchestrator.promoteUnbackedQueries({
      ...args,
      promote: (sourceId, ids) => this.promoteQueries(sourceId, ids),
    });
  }

  demoteQueries(sourceId: string, queryIds: string[]): Promise<{ demoted: number }> {
    return this.orchestrator.demoteQueries(sourceId, queryIds);
  }

  reconcileSource(sourceId: string): Promise<{ tombstoned: number; orphanRulesDeleted: number }> {
    return this.withSourceWrite(sourceId, () => this.orchestrator.reconcileSource(sourceId), {
      waitForLease: false,
    });
  }
}
