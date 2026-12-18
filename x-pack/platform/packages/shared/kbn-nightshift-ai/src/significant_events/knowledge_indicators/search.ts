/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, compact, intersection, isString, uniq } from 'lodash';
import {
  groupFeaturesAcrossSources,
  type AggregatedFeature,
  type Feature,
  type QueryLink,
  type VisualizationLink,
} from '@kbn/significant-events-schema';
import type {
  KnowledgeIndicatorFeature,
  KnowledgeIndicatorQuery,
  KnowledgeIndicatorVisualization,
  SearchKnowledgeIndicator,
  SearchKnowledgeIndicatorsInput,
  SearchKnowledgeIndicatorsOutput,
  TopologySeedResolution,
} from './types';
import {
  featureToKnowledgeIndicatorFeature,
  queryLinkToKnowledgeIndicatorQuery,
  visualizationLinkToKnowledgeIndicatorVisualization,
} from './mappers';

export const DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE = 50;
const FEATURE_ID_FETCH_BATCH_SIZE = 5_000;

interface NormalizedParams {
  searchText: string | undefined;
  page: number;
  perPage: number;
  includeFeatures: boolean;
  includeQueries: boolean;
  includeVisualizations: boolean;
}

const isFeatureIndicator = (ki: SearchKnowledgeIndicator): ki is KnowledgeIndicatorFeature =>
  ki.kind === 'feature';

const isQueryIndicator = (ki: SearchKnowledgeIndicator): ki is KnowledgeIndicatorQuery =>
  ki.kind === 'query';

const isVisualizationIndicator = (
  ki: SearchKnowledgeIndicator
): ki is KnowledgeIndicatorVisualization => ki.kind === 'visualization';

/** Features first, then queries, then visualizations. */
const KIND_ORDER: Record<SearchKnowledgeIndicator['kind'], number> = {
  feature: 0,
  query: 1,
  visualization: 2,
};

// Collects all source/target endpoints of dependency features that reference any of the seed IDs.
// Called once per filter pass so entity expansion doesn't re-scan the indicator list per indicator.
// Copies folded into one row may disagree on endpoints, so every instance is inspected.
function buildConnectedEndpoints(
  indicators: SearchKnowledgeIndicator[],
  featureIds: Set<string>
): Set<string> {
  const endpoints = new Set<string>();
  for (const ki of indicators) {
    if (!isFeatureIndicator(ki) || ki.feature.type !== 'dependency') continue;
    for (const { id, properties } of ki.feature.instances) {
      const { source, target } = properties;
      if (
        (isString(source) && featureIds.has(source)) ||
        (isString(target) && featureIds.has(target)) ||
        featureIds.has(id)
      ) {
        if (isString(source)) endpoints.add(source);
        if (isString(target)) endpoints.add(target);
      }
    }
  }
  return endpoints;
}

function instanceMatchesTopology(
  feature: Feature,
  featureIds: Set<string>,
  connectedEndpoints: Set<string>
): boolean {
  if (featureIds.has(feature.id)) return true;
  const { type, properties } = feature;
  if (type === 'dependency') {
    const { source, target } = properties;
    return (
      (isString(source) && featureIds.has(source)) || (isString(target) && featureIds.has(target))
    );
  }
  if (type === 'entity') {
    const { name, technology } = properties;
    return (
      (isString(name) && connectedEndpoints.has(name)) ||
      (isString(technology) && connectedEndpoints.has(technology))
    );
  }
  return false;
}

const featureMatchesTopology = (
  { feature }: KnowledgeIndicatorFeature,
  featureIds: Set<string>,
  connectedEndpoints: Set<string>
): boolean =>
  feature.instances.some((instance) =>
    instanceMatchesTopology(instance, featureIds, connectedEndpoints)
  );

/** Orders sources by slug, which people read, and falls back to the id for unknown sources. */
type SourceSortKey = (sourceId: string) => string;

const compareFeatures = (
  current: KnowledgeIndicatorFeature,
  next: KnowledgeIndicatorFeature,
  sourceSortKey: SourceSortKey
): number => {
  const byConfidence = (next.feature.confidence ?? 0) - (current.feature.confidence ?? 0);
  if (byConfidence !== 0) {
    return byConfidence;
  }
  const bySourceCount = next.feature.sources.length - current.feature.sources.length;
  if (bySourceCount !== 0) {
    return bySourceCount;
  }
  const bySource = sourceSortKey(current.feature.source_id).localeCompare(
    sourceSortKey(next.feature.source_id)
  );
  if (bySource !== 0) {
    return bySource;
  }

  const byId = current.feature.id.localeCompare(next.feature.id);
  return byId !== 0 ? byId : current.feature.uuid.localeCompare(next.feature.uuid);
};

const compareQueries = (
  current: KnowledgeIndicatorQuery,
  next: KnowledgeIndicatorQuery,
  sourceSortKey: SourceSortKey
): number => {
  const byScore = (next.query.severity_score ?? -1) - (current.query.severity_score ?? -1);
  if (byScore !== 0) {
    return byScore;
  }
  const bySource = sourceSortKey(current.source_id).localeCompare(sourceSortKey(next.source_id));
  if (bySource !== 0) {
    return bySource;
  }

  const byId = current.query.id.localeCompare(next.query.id);
  return byId !== 0 ? byId : current.rule.id.localeCompare(next.rule.id);
};

const compareVisualizations = (
  current: KnowledgeIndicatorVisualization,
  next: KnowledgeIndicatorVisualization,
  sourceSortKey: SourceSortKey
): number => {
  const bySource = sourceSortKey(current.source_id).localeCompare(sourceSortKey(next.source_id));
  return bySource !== 0 ? bySource : current.visualization.id.localeCompare(next.visualization.id);
};

function normalizeParams(params: SearchKnowledgeIndicatorsInput): NormalizedParams {
  const searchText = params.search_text ? params.search_text.trim() : undefined;
  const page = typeof params.page === 'number' && params.page > 0 ? Math.floor(params.page) : 1;
  const requestedPageSize = params.per_page;
  const perPage =
    typeof requestedPageSize === 'number' && requestedPageSize > 0
      ? Math.floor(requestedPageSize)
      : DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE;
  const kinds = params.kind?.length ? params.kind : undefined;

  return {
    searchText,
    page,
    perPage,
    includeFeatures: !kinds || kinds.includes('feature'),
    includeQueries: !kinds || kinds.includes('query'),
    // Only on request: callers that omit `kind` predate visualization KIs.
    includeVisualizations: Boolean(kinds?.includes('visualization')),
  };
}

async function resolveSourceIds(
  params: SearchKnowledgeIndicatorsInput,
  getSourceIds: () => Promise<string[]>
): Promise<string[]> {
  const accessible = await getSourceIds();
  const requested = params.source_ids?.length
    ? intersection(uniq(params.source_ids), accessible)
    : accessible;
  return compact(
    requested.filter((sourceId) => typeof sourceId === 'string' && sourceId.length > 0)
  );
}

async function fetchFeatureIndicators({
  sourceIds,
  searchText,
  featureTypes,
  featureIds,
  selectedFeatureUuids,
  getFeatures,
  onFeatureFetchError,
}: {
  sourceIds: string[];
  searchText: string | undefined;
  featureTypes: SearchKnowledgeIndicatorsInput['feature_types'];
  featureIds: string[] | undefined;
  selectedFeatureUuids: string[] | undefined;
  getFeatures: (
    sourceId: string,
    options: {
      searchText?: string;
      featureTypes?: SearchKnowledgeIndicatorsInput['feature_types'];
      featureIds?: string[];
    }
  ) => Promise<Feature[]>;
  onFeatureFetchError?: (sourceId: string, error: unknown) => void;
}): Promise<KnowledgeIndicatorFeature[]> {
  const featureIdBatches =
    featureIds === undefined ? [undefined] : chunk(featureIds, FEATURE_ID_FETCH_BATCH_SIZE);
  const requests = sourceIds.flatMap((sourceId) =>
    featureIdBatches.map((batch) => ({
      sourceId,
      promise: getFeatures(sourceId, {
        searchText,
        featureTypes,
        featureIds: batch,
      }),
    }))
  );
  const results = await Promise.allSettled(requests.map(({ promise }) => promise));

  const features: Feature[] = [];
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      onFeatureFetchError?.(requests[index].sourceId, result.reason);
      return;
    }
    features.push(...result.value);
  });

  const selected = new Set(selectedFeatureUuids);
  return groupFeaturesAcrossSources(features)
    .map((feature): AggregatedFeature => {
      const selectedInstance = feature.instances.find(({ uuid }) => selected.has(uuid));
      return selectedInstance
        ? { ...selectedInstance, sources: feature.sources, instances: feature.instances }
        : feature;
    })
    .map(featureToKnowledgeIndicatorFeature);
}

async function fetchQueryIndicators(
  sourceIds: string[],
  options: {
    searchText: string | undefined;
    queryTypes: SearchKnowledgeIndicatorsInput['query_types'];
    queryIds: string[] | undefined;
    ruleIds: string[] | undefined;
    ruleBacked: boolean | undefined;
  },
  getQueries: (
    sourceIds: string[],
    options: {
      searchText?: string;
      queryTypes?: SearchKnowledgeIndicatorsInput['query_types'];
      queryIds?: string[];
      ruleIds?: string[];
      ruleBacked?: boolean;
    }
  ) => Promise<QueryLink[]>
): Promise<KnowledgeIndicatorQuery[]> {
  const links = await getQueries(sourceIds, options);
  return links.map(queryLinkToKnowledgeIndicatorQuery);
}

type FeatureIdMatcher =
  | { mode: 'snapshot'; featureIds: Set<string> }
  | { mode: 'in_memory'; featureIds: Set<string>; connectedEndpoints: Set<string> };

function buildFeatureIdMatcher(
  indicators: SearchKnowledgeIndicator[],
  params: SearchKnowledgeIndicatorsInput,
  expandedFeatureIds: string[] | undefined
): FeatureIdMatcher | undefined {
  if (expandedFeatureIds) {
    return { mode: 'snapshot', featureIds: new Set(expandedFeatureIds) };
  }
  if (!params.feature_ids?.length) {
    return undefined;
  }
  const featureIds = new Set(params.feature_ids);
  return {
    mode: 'in_memory',
    featureIds,
    connectedEndpoints: buildConnectedEndpoints(indicators, featureIds),
  };
}

function featureMatchesIds(indicator: KnowledgeIndicatorFeature, matcher: FeatureIdMatcher) {
  return matcher.mode === 'snapshot'
    ? matcher.featureIds.has(indicator.feature.id)
    : featureMatchesTopology(indicator, matcher.featureIds, matcher.connectedEndpoints);
}

function filterIndicators(
  indicators: SearchKnowledgeIndicator[],
  params: SearchKnowledgeIndicatorsInput,
  expandedFeatureIds: string[] | undefined
): SearchKnowledgeIndicator[] {
  const matcher = buildFeatureIdMatcher(indicators, params, expandedFeatureIds);

  return indicators.filter((indicator) => {
    if (isFeatureIndicator(indicator)) {
      return (
        (!params.feature_types?.length || params.feature_types.includes(indicator.feature.type)) &&
        (!matcher || featureMatchesIds(indicator, matcher))
      );
    }

    if (isVisualizationIndicator(indicator)) {
      return (
        !params.visualization_ids?.length ||
        params.visualization_ids.includes(indicator.visualization.id)
      );
    }

    return (
      (!params.query_types?.length || params.query_types.includes(indicator.query.type)) &&
      (!params.query_ids?.length || params.query_ids.includes(indicator.query.id)) &&
      (!params.rule_ids?.length || params.rule_ids.includes(indicator.rule.id)) &&
      (params.rule_backed === undefined || params.rule_backed === indicator.rule.backed)
    );
  });
}

function sortIndicators(
  indicators: SearchKnowledgeIndicator[],
  sourceSortKey: SourceSortKey
): SearchKnowledgeIndicator[] {
  return [...indicators].sort((a, b) => {
    if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (isFeatureIndicator(a) && isFeatureIndicator(b)) return compareFeatures(a, b, sourceSortKey);
    if (isQueryIndicator(a) && isQueryIndicator(b)) return compareQueries(a, b, sourceSortKey);
    if (isVisualizationIndicator(a) && isVisualizationIndicator(b)) {
      return compareVisualizations(a, b, sourceSortKey);
    }
    return 0;
  });
}

export async function searchKnowledgeIndicators({
  getSourceIds,
  getSourceSlug,
  getFeatures,
  getQueries,
  getVisualizations,
  resolveTopologySeeds,
  onFeatureFetchError,
  params,
}: {
  getSourceIds(): Promise<string[]>;
  /** Slug of a source id, used to order results. Ids sort as is when it is omitted. */
  getSourceSlug?(sourceId: string): string | undefined;
  resolveTopologySeeds(
    seedIds: string[],
    sourceIds: string[]
  ): Promise<TopologySeedResolution | undefined>;
  getFeatures(
    sourceId: string,
    options: {
      searchText?: string;
      featureTypes?: SearchKnowledgeIndicatorsInput['feature_types'];
      featureIds?: string[];
    }
  ): Promise<Feature[]>;
  getQueries(
    sourceIds: string[],
    options: {
      searchText?: string;
      queryTypes?: SearchKnowledgeIndicatorsInput['query_types'];
      queryIds?: string[];
      ruleIds?: string[];
      ruleBacked?: boolean;
    }
  ): Promise<QueryLink[]>;
  /** Visualization KIs of the sources. A caller without them returns none for `kind: ['visualization']`. */
  getVisualizations?(
    sourceIds: string[],
    options: { searchText?: string; visualizationIds?: string[] }
  ): Promise<VisualizationLink[]>;
  onFeatureFetchError?: (sourceId: string, error: unknown) => void;
  params: SearchKnowledgeIndicatorsInput;
}): Promise<SearchKnowledgeIndicatorsOutput> {
  // Step 1: Normalize inputs.
  const normalized = normalizeParams(params);

  // Step 2: Resolve sources (requested ∩ accessible).
  const sourceIds = await resolveSourceIds(params, getSourceIds);
  const hasRequestedSourceIds = Array.isArray(params.source_ids) && params.source_ids.length > 0;
  // Handle the case where no sources are accessible and sources were requested.
  if (hasRequestedSourceIds && sourceIds.length === 0) {
    return {
      knowledge_indicators: [],
      page: normalized.page,
      per_page: normalized.perPage,
      returned: 0,
      total: 0,
      has_more: false,
      next_page: null,
    };
  }

  const seedIds = params.feature_ids?.length ? uniq(params.feature_ids) : undefined;
  const topologyResolution =
    normalized.includeFeatures && seedIds
      ? await resolveTopologySeeds(seedIds, sourceIds)
      : undefined;
  const expandedFeatureIds = topologyResolution?.featureIds;

  const features = normalized.includeFeatures
    ? await fetchFeatureIndicators({
        sourceIds,
        searchText: normalized.searchText,
        featureTypes: params.feature_types,
        featureIds: expandedFeatureIds ?? (normalized.searchText ? seedIds : undefined),
        selectedFeatureUuids: topologyResolution?.selectedFeatureUuids,
        getFeatures,
        onFeatureFetchError,
      })
    : [];

  const queries = normalized.includeQueries
    ? await fetchQueryIndicators(
        sourceIds,
        {
          searchText: normalized.searchText,
          queryTypes: params.query_types,
          queryIds: params.query_ids,
          ruleIds: params.rule_ids,
          ruleBacked: params.rule_backed,
        },
        getQueries
      )
    : [];

  const visualizations =
    normalized.includeVisualizations && getVisualizations
      ? (
          await getVisualizations(sourceIds, {
            searchText: normalized.searchText,
            visualizationIds: params.visualization_ids,
          })
        ).map(visualizationLinkToKnowledgeIndicatorVisualization)
      : [];

  const sorted = sortIndicators(
    filterIndicators([...features, ...queries, ...visualizations], params, expandedFeatureIds),
    (sourceId) => getSourceSlug?.(sourceId) ?? sourceId
  );
  const offset = (normalized.page - 1) * normalized.perPage;
  const knowledgeIndicators = sorted.slice(offset, offset + normalized.perPage);
  const hasMore = normalized.page * normalized.perPage < sorted.length;
  return {
    knowledge_indicators: knowledgeIndicators,
    page: normalized.page,
    per_page: normalized.perPage,
    returned: knowledgeIndicators.length,
    total: sorted.length,
    has_more: hasMore,
    next_page: hasMore ? normalized.page + 1 : null,
  };
}
