/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerSortShorthand } from '@elastic/esql';
import type { Feature, QueryLink, VisualizationLink } from '@kbn/significant-events-schema';
import { QUERY_TYPE_STATS } from '@kbn/significant-events-schema';
import {
  isStoredFeatureKnowledgeIndicator,
  isStoredQueryKnowledgeIndicator,
  isStoredVisualizationKnowledgeIndicator,
} from '../data_stream';
import {
  combineWhere,
  inPredicate,
  notInPredicate,
  IS_NOT_DELETED,
  IS_NOT_EXCLUDED,
  IS_NOT_EXPIRED,
} from '../esql_helpers';
import {
  EXCLUDED,
  FEATURE_SLUG,
  FEATURE_TYPE,
  ID,
  KI_TYPE_FEATURE,
  KI_TYPE_QUERY,
  KI_TYPE_VISUALIZATION,
  QUERY_RULE_ID,
  QUERY_RULE_BACKED,
  QUERY_TYPE,
  SOURCE_ID,
  TYPE,
  type KnowledgeIndicatorType,
} from '../fields';
import { fromStoredFeature, fromStoredQuery, fromStoredVisualization } from './serializers';
import { StatusError } from '../../errors/status_error';
import type { LatestRevisionCursor, RevisionReader } from './revision_reader';
import type { LatestSourceWhereCondition } from '../../significant_events/latest_source_query';
import type { RuleUnbackedFilter } from './types';

export type TopologyFeaturePageCursor = LatestRevisionCursor;

function ruleUnbackedPostGroupingWhere(
  filter: RuleUnbackedFilter | undefined
): LatestSourceWhereCondition | undefined {
  switch (filter) {
    case 'include':
      return undefined;
    case 'only':
      return esql.exp`${esql.col(QUERY_RULE_BACKED)} == false`;
    case 'exclude':
    default:
      return esql.exp`${esql.col(QUERY_RULE_BACKED)} == true`;
  }
}

/**
 * Read side of the knowledge indicator store. Every method is scoped to the
 * space of the injected `RevisionReader`, including the ones that take no
 * source id (`getRuleBackedQueryLinks`, `getPromotableUnbackedQueries`,
 * `findFeaturesByIds`): "all sources" means all sources in that space.
 */
export class IndicatorReader {
  constructor(private readonly revisionReader: RevisionReader) {}

  countKnowledgeIndicators(type: KnowledgeIndicatorType): Promise<number> {
    return this.revisionReader.countLatestRevisions(inPredicate(TYPE, [type]), IS_NOT_DELETED);
  }

  /** Distinct live entity slugs, matching the entities `getFeatures` returns but without its limit. */
  countEntities(sourceIds: string[]): Promise<number> {
    if (sourceIds.length === 0) {
      return Promise.resolve(0);
    }

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, sourceIds)
    );
    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      IS_NOT_EXCLUDED,
      IS_NOT_EXPIRED,
      inPredicate(FEATURE_TYPE, ['entity'])
    );

    return this.revisionReader.countLatestRevisions(where, postGroupingWhere, FEATURE_SLUG);
  }

  countFeatures(sourceIds: string[]): Promise<number> {
    if (sourceIds.length === 0) {
      return Promise.resolve(0);
    }

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, sourceIds)
    );
    const postGroupingWhere = combineWhere(IS_NOT_DELETED, IS_NOT_EXCLUDED, IS_NOT_EXPIRED);

    return this.revisionReader.countLatestRevisions(where, postGroupingWhere);
  }

  countUnbackedQueries(sourceIds: string[]): Promise<number> {
    if (sourceIds.length === 0) {
      return Promise.resolve(0);
    }

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_QUERY]),
      inPredicate(SOURCE_ID, sourceIds)
    );
    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      IS_NOT_EXPIRED,
      ruleUnbackedPostGroupingWhere('only')
    );

    return this.revisionReader.countLatestRevisions(where, postGroupingWhere);
  }

  countRuleBackedQueries(sourceIds: string[]): Promise<number> {
    if (sourceIds.length === 0) {
      return Promise.resolve(0);
    }

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_QUERY]),
      inPredicate(SOURCE_ID, sourceIds)
    );
    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      IS_NOT_EXPIRED,
      esql.exp`${esql.col(QUERY_RULE_BACKED)} == true`
    );

    return this.revisionReader.countLatestRevisions(where, postGroupingWhere);
  }

  async getFeatures(
    sources: string | string[],
    options: {
      type?: string[];
      excludedType?: string[];
      id?: string[];
      featureIds?: string[];
      minConfidence?: number;
      limit?: number;
      includeExcluded?: boolean;
      includeExpired?: boolean;
      sort?: ComposerSortShorthand[];
    } = {}
  ): Promise<{ hits: Feature[] }> {
    const sourceIds = Array.isArray(sources) ? sources : [sources];
    if (sourceIds.length === 0) {
      return { hits: [] };
    }

    const minConfidenceFilter =
      typeof options.minConfidence === 'number'
        ? esql.exp`\`feature.confidence\` >= ${options.minConfidence}`
        : undefined;

    const featureTypesFilter = options.type?.length
      ? inPredicate(FEATURE_TYPE, options.type)
      : undefined;
    const excludedFeatureTypesFilter = options.excludedType?.length
      ? notInPredicate(FEATURE_TYPE, options.excludedType)
      : undefined;
    const featureIdsFilter = options.featureIds?.length
      ? inPredicate(FEATURE_SLUG, options.featureIds)
      : undefined;

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, sourceIds),
      inPredicate(ID, options.id ?? [])
    );

    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      options.includeExcluded ? undefined : IS_NOT_EXCLUDED,
      options.includeExpired ? undefined : IS_NOT_EXPIRED,
      featureTypesFilter,
      excludedFeatureTypesFilter,
      featureIdsFilter,
      minConfidenceFilter
    );

    const docs = await this.revisionReader.fetchLatestRevisions(
      where,
      postGroupingWhere,
      options.sort ?? [['feature.confidence', 'DESC']],
      options.limit
    );
    const hits = docs.filter(isStoredFeatureKnowledgeIndicator).map(fromStoredFeature);
    return { hits };
  }

  async getTopologyFeaturesPage({
    sourceIds,
    featureTypes,
    asOf,
    after,
    size,
  }: {
    sourceIds: string[];
    featureTypes: string[];
    asOf: string;
    after?: TopologyFeaturePageCursor;
    size: number;
  }): Promise<{ hits: Feature[]; nextCursor?: TopologyFeaturePageCursor }> {
    if (sourceIds.length === 0) {
      return { hits: [] };
    }

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, sourceIds)
    );
    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      IS_NOT_EXCLUDED,
      esql.exp`expires_at IS NULL OR expires_at >= TO_DATETIME(${esql.str(asOf)})`,
      inPredicate(FEATURE_TYPE, featureTypes)
    );
    const { hits, nextCursor } = await this.revisionReader.fetchLatestRevisionsPage({
      where,
      postGroupingWhere,
      asOf,
      after,
      size,
    });

    return {
      hits: hits.filter(isStoredFeatureKnowledgeIndicator).map(fromStoredFeature),
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  async getExcludedFeatures(sourceId: string): Promise<{ hits: Feature[] }> {
    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, [sourceId])
    );
    const docs = await this.revisionReader.fetchLatestRevisions(
      where,
      esql.exp`${esql.col(EXCLUDED)} == true`,
      [['@timestamp', 'DESC']]
    );
    const hits = docs.filter(isStoredFeatureKnowledgeIndicator).map(fromStoredFeature);
    return { hits };
  }

  async getFeatureSourcesBySlug(
    sourceIds: string[],
    featureType: string,
    slugs: string[]
  ): Promise<Map<string, string[]>> {
    const bySlug = new Map<string, string[]>();
    if (sourceIds.length === 0 || slugs.length === 0) {
      return bySlug;
    }
    // Tombstones carry no `feature.*` fields: filtering on them before the latest-per-group pick
    // would resurface deleted features through their previous revision.
    const docs = await this.revisionReader.fetchLatestRevisions(
      combineWhere(inPredicate(SOURCE_ID, sourceIds), inPredicate(TYPE, [KI_TYPE_FEATURE])),
      combineWhere(
        IS_NOT_DELETED,
        IS_NOT_EXCLUDED,
        IS_NOT_EXPIRED,
        inPredicate(FEATURE_TYPE, [featureType]),
        inPredicate(FEATURE_SLUG, slugs)
      )
    );
    for (const doc of docs) {
      if (!isStoredFeatureKnowledgeIndicator(doc)) continue;
      const slug = doc.feature.slug;
      const sources = bySlug.get(slug) ?? [];
      if (!sources.includes(doc['source.id'])) sources.push(doc['source.id']);
      bySlug.set(slug, sources);
    }
    return bySlug;
  }

  async getFeature(sourceId: string, id: string): Promise<Feature> {
    const { hits } = await this.getFeatures(sourceId, { id: [id] });
    if (hits.length === 0) {
      throw new StatusError(`Feature ${id} not found`, 404);
    }
    return hits[0];
  }

  /**
   * Returns the newest timestamp among active latest feature revisions for a
   * source, optionally scoped to a set of feature types. A latest revision
   * must be live, included, and unexpired to count.
   */
  async getLatestRevisionTimestamp(
    sourceId: string,
    options: { types?: string[] } = {}
  ): Promise<{ '@timestamp': string } | null> {
    const featureTypesFilter = inPredicate(FEATURE_TYPE, options.types ?? []);
    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_FEATURE]),
      inPredicate(SOURCE_ID, [sourceId])
    );

    const timestamp = await this.revisionReader.fetchLatestRevisionTimestamp(
      where,
      combineWhere(IS_NOT_DELETED, IS_NOT_EXCLUDED, IS_NOT_EXPIRED, featureTypesFilter)
    );
    return timestamp === null ? null : { '@timestamp': timestamp };
  }

  async getQueryLinks(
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
    if (sourceIds.length === 0) {
      return [];
    }
    const minSeverityFilter =
      typeof filters?.minSeverityScore === 'number'
        ? esql.exp`\`query.severity_score\` >= ${filters.minSeverityScore}`
        : undefined;
    const queryTypesFilter = filters?.queryTypes?.length
      ? inPredicate(QUERY_TYPE, filters.queryTypes)
      : undefined;
    const ruleIdsFilter = filters?.ruleIds?.length
      ? inPredicate(QUERY_RULE_ID, filters.ruleIds)
      : undefined;

    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_QUERY]),
      inPredicate(SOURCE_ID, sourceIds),
      inPredicate(ID, filters?.queryIds ?? [])
    );

    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      filters?.includeExpired ? undefined : IS_NOT_EXPIRED,
      ruleUnbackedPostGroupingWhere(filters?.ruleUnbacked ?? 'exclude'),
      queryTypesFilter,
      ruleIdsFilter,
      minSeverityFilter
    );

    const docs = await this.revisionReader.fetchLatestRevisions(where, postGroupingWhere);
    return docs.filter(isStoredQueryKnowledgeIndicator).map(fromStoredQuery);
  }

  /** The live visualization KIs of the given sources. No sources gives none. */
  async getVisualizationLinks(
    sourceIds: string[],
    filters?: { visualizationIds?: string[]; includeExpired?: boolean }
  ): Promise<VisualizationLink[]> {
    if (sourceIds.length === 0) {
      return [];
    }
    const where = combineWhere(
      inPredicate(TYPE, [KI_TYPE_VISUALIZATION]),
      inPredicate(SOURCE_ID, sourceIds),
      inPredicate(ID, filters?.visualizationIds ?? [])
    );
    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      filters?.includeExpired ? undefined : IS_NOT_EXPIRED
    );

    const docs = await this.revisionReader.fetchLatestRevisions(where, postGroupingWhere);
    return docs.filter(isStoredVisualizationKnowledgeIndicator).map(fromStoredVisualization);
  }

  async getSourceToQueryLinksMap(
    sourceIds: string[],
    options: { includeExpired?: boolean } = {}
  ): Promise<Record<string, QueryLink[]>> {
    const links = await this.getQueryLinks(sourceIds, {
      ruleUnbacked: 'include',
      includeExpired: options.includeExpired,
    });
    const result: Record<string, QueryLink[]> = {};
    for (const sourceId of sourceIds) {
      result[sourceId] = [];
    }
    for (const link of links) {
      if (!result[link.source_id]) {
        result[link.source_id] = [];
      }
      result[link.source_id].push(link);
    }
    return result;
  }

  async bulkGetQueriesByIds(
    sourceId: string,
    ids: string[],
    options: { includeExpired?: boolean } = {}
  ): Promise<QueryLink[]> {
    if (ids.length === 0) return [];
    return this.getQueryLinks([sourceId], {
      queryIds: ids,
      ruleUnbacked: 'include',
      includeExpired: options.includeExpired,
    });
  }

  async getRuleBackedQueryLinks(): Promise<QueryLink[]> {
    const where = inPredicate(TYPE, [KI_TYPE_QUERY]);

    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      esql.exp`${esql.col(QUERY_RULE_BACKED)} == true`
    );

    const docs = await this.revisionReader.fetchLatestRevisions(where, postGroupingWhere);
    return docs.filter(isStoredQueryKnowledgeIndicator).map(fromStoredQuery);
  }

  /**
   * Returns all unbacked, non-STATS queries across sources. Filtering by
   * `query.query_type != stats` happens via the post-grouping WHERE so the
   * latest revision drives the decision.
   */
  async getPromotableUnbackedQueries(filters?: {
    minSeverityScore?: number;
  }): Promise<QueryLink[]> {
    const minSeverityFilter =
      typeof filters?.minSeverityScore === 'number'
        ? esql.exp`\`query.severity_score\` >= ${filters.minSeverityScore}`
        : undefined;

    const where = inPredicate(TYPE, [KI_TYPE_QUERY]);

    const postGroupingWhere = combineWhere(
      IS_NOT_DELETED,
      IS_NOT_EXPIRED,
      esql.exp`\`query.rule_backed\` == false`,
      esql.exp`\`query.query_type\` != ${esql.str(QUERY_TYPE_STATS)}`,
      minSeverityFilter
    );

    const docs = await this.revisionReader.fetchLatestRevisions(where, postGroupingWhere);
    return docs.filter(isStoredQueryKnowledgeIndicator).map(fromStoredQuery);
  }

  async findFeaturesByIds(ids: string[]): Promise<Array<{ id: string; source_id: string }>> {
    if (ids.length === 0) return [];
    const where = combineWhere(inPredicate(TYPE, [KI_TYPE_FEATURE]), inPredicate(ID, ids));
    const docs = await this.revisionReader.fetchLatestRevisions(where, IS_NOT_DELETED);
    return docs.filter(isStoredFeatureKnowledgeIndicator).map((doc) => ({
      id: doc.id,
      source_id: doc['source.id'],
    }));
  }

  /**
   * Returns distinct source ids that have at least one active (non-deleted) KI revision.
   */
  async getSourceIdsWithKnowledgeIndicators(): Promise<string[]> {
    const where = inPredicate(TYPE, [KI_TYPE_FEATURE, KI_TYPE_QUERY]);
    return this.revisionReader.fetchDistinctSourceIds(where, IS_NOT_DELETED);
  }
}
