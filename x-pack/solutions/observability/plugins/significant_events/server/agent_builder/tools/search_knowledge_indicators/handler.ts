/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { searchKnowledgeIndicators } from '@kbn/nightshift-ai';
import type {
  KnowledgeIndicatorFeature,
  KnowledgeIndicatorQuery,
  KnowledgeIndicatorVisualization,
  SearchKnowledgeIndicator,
  SearchKnowledgeIndicatorsInput,
} from '@kbn/nightshift-ai';
import type { Feature, StreamQuery } from '@kbn/significant-events-schema';
import {
  COMPUTED_FEATURE_TYPES,
  INFERRED_FEATURE_TYPES,
  MAX_FEATURE_ARRAY_ITEMS,
} from '@kbn/significant-events-schema';
import type { Logger } from '@kbn/core/server';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type {
  KnowledgeIndicatorClient,
  RuleUnbackedFilter,
  TopologySnapshotClient,
} from '../../../lib/knowledge_indicators';
import type { SourceCatalog } from '../../utils/resolve_source_slugs';
import { presentSlug, toSourceRef } from '../../utils/resolve_source_slugs';

export const KNOWLEDGE_INDICATOR_FEATURE_TYPES = [
  ...COMPUTED_FEATURE_TYPES,
  ...INFERRED_FEATURE_TYPES,
] as const;

export type KnowledgeIndicatorFeatureType = (typeof KNOWLEDGE_INDICATOR_FEATURE_TYPES)[number];

export type KISearchView = 'compact' | 'full';
export type StrippedFeatureKeys = keyof Pick<
  KnowledgeIndicatorFeature['feature'],
  'uuid' | 'run_id' | 'updated_at' | 'expires_at' | 'confidence' | 'evidence_doc_ids'
>;

export type CompactFeature = Omit<Feature, StrippedFeatureKeys> & {
  /** Slugs of every source holding this feature. */
  sources: string[];
  evidence_count?: number;
  tags_count?: number;
  meta_keys_omitted?: number;
  meta_array_items_omitted?: Record<string, number>;
};

export type CompactQuery = StreamQuery;

export interface CompactKnowledgeIndicatorFeature {
  kind: 'feature';
  feature: CompactFeature;
}

export interface CompactKnowledgeIndicatorQuery extends Omit<KnowledgeIndicatorQuery, 'query'> {
  query: CompactQuery;
}

/** Visualization KIs are small, so the compact view returns them whole. */
export type CompactKnowledgeIndicator =
  | CompactKnowledgeIndicatorFeature
  | CompactKnowledgeIndicatorQuery
  | KnowledgeIndicatorVisualization;

export interface KISearchTopologyExpansion {
  truncated: boolean;
}

interface KISearchEnvelope {
  page: number;
  per_page: number;
  returned: number;
  total: number;
  has_more: boolean;
  next_page: number | null;
  sources: Array<ReturnType<typeof toSourceRef>>;
  topology_expansion?: KISearchTopologyExpansion | null;
}

export type KISearchOutput =
  | (KISearchEnvelope & { view: 'compact'; knowledge_indicators: CompactKnowledgeIndicator[] })
  | (KISearchEnvelope & { view: 'full'; knowledge_indicators: SearchKnowledgeIndicator[] });

type ComputedFeatureType = (typeof COMPUTED_FEATURE_TYPES)[number];

const COMPUTED_FEATURE_TYPE_SET = new Set<string>(COMPUTED_FEATURE_TYPES);

function isComputedFeatureType(type: string): type is ComputedFeatureType {
  return COMPUTED_FEATURE_TYPE_SET.has(type);
}

const MAX_DATASET_ANALYSIS_FIELDS = 10;
const MAX_LOG_SAMPLES = 1;
const MAX_LOG_PATTERNS = 1;
export const MAX_COMPACT_META_ARRAY_SAMPLE = 3;
export const MAX_COMPACT_META_KEYS = 10;

// Feature meta is a flat Record<string, scalar | array> — see baseFeatureSchema in
// kbn-significant-events-schema. Keep the first MAX_COMPACT_META_KEYS keys; sample
// array values to MAX_COMPACT_META_ARRAY_SAMPLE items and record omissions in
// meta_array_items_omitted. Unexpected object values are left as-is (schema violation).
function truncateMeta(meta: Record<string, unknown>): {
  meta: Record<string, unknown>;
  omittedKeys: number;
  arrayItemsOmitted: Record<string, number>;
} {
  const entries = Object.entries(meta);
  const arrayItemsOmitted: Record<string, number> = {};
  const kept = entries.slice(0, MAX_COMPACT_META_KEYS).map(([key, value]) => {
    if (Array.isArray(value)) {
      if (value.length > MAX_COMPACT_META_ARRAY_SAMPLE) {
        arrayItemsOmitted[key] = value.length - MAX_COMPACT_META_ARRAY_SAMPLE;
        return [key, value.slice(0, MAX_COMPACT_META_ARRAY_SAMPLE)];
      }
      return [key, value];
    }

    return [key, value];
  });

  return {
    meta: Object.fromEntries(kept),
    omittedKeys: Math.max(0, entries.length - MAX_COMPACT_META_KEYS),
    arrayItemsOmitted,
  };
}

function truncateComputedProperties(
  type: ComputedFeatureType,
  properties: Record<string, unknown>
): Record<string, unknown> {
  if (type === 'dataset_analysis') {
    const analysis = properties.analysis as
      | { total?: number; sampled?: number; fields?: Record<string, unknown> }
      | undefined;
    const fields = analysis?.fields ?? {};
    const allKeys = Object.keys(fields);
    return {
      analysis: {
        total: analysis?.total,
        sampled: analysis?.sampled,
        field_names: allKeys.slice(0, MAX_DATASET_ANALYSIS_FIELDS),
        fields_count: allKeys.length,
        truncated: allKeys.length > MAX_DATASET_ANALYSIS_FIELDS,
      },
    };
  }

  if (type === 'error_logs' || type === 'log_samples') {
    const samples = (properties.samples as unknown[]) ?? [];
    return {
      samples: samples.slice(0, MAX_LOG_SAMPLES),
      samples_count: samples.length,
      truncated: samples.length > MAX_LOG_SAMPLES,
    };
  }

  if (type === 'log_patterns') {
    const patterns = (properties.patterns as unknown[]) ?? [];
    return {
      patterns: patterns.slice(0, MAX_LOG_PATTERNS),
      patterns_count: patterns.length,
      truncated: patterns.length > MAX_LOG_PATTERNS,
    };
  }

  return properties;
}

interface BoundedArray<T> {
  items: T[] | undefined;
  count?: number;
}

function boundArray<T>(values: T[] | undefined): BoundedArray<T> {
  if (values === undefined || values.length <= MAX_FEATURE_ARRAY_ITEMS) {
    return { items: values };
  }

  return { items: values.slice(0, MAX_FEATURE_ARRAY_ITEMS), count: values.length };
}

function toCompactFeatureKI(ki: KnowledgeIndicatorFeature): CompactKnowledgeIndicatorFeature {
  const {
    uuid,
    run_id,
    updated_at,
    expires_at,
    confidence,
    evidence_doc_ids,
    filter,
    instances,
    ...rest
  } = ki.feature;

  const properties = isComputedFeatureType(rest.type)
    ? truncateComputedProperties(rest.type, rest.properties)
    : rest.properties;

  const { items: evidence, count: evidenceCount } = boundArray(rest.evidence);
  const { items: tags, count: tagsCount } = boundArray(rest.tags);

  const metaResult = rest.meta ? truncateMeta(rest.meta) : undefined;

  return {
    kind: 'feature',
    feature: {
      ...rest,
      properties,
      evidence,
      tags,
      meta: metaResult?.meta,
      ...(evidenceCount !== undefined ? { evidence_count: evidenceCount } : {}),
      ...(tagsCount !== undefined ? { tags_count: tagsCount } : {}),
      ...(metaResult && metaResult.omittedKeys > 0
        ? { meta_keys_omitted: metaResult.omittedKeys }
        : {}),
      ...(metaResult && Object.keys(metaResult.arrayItemsOmitted).length > 0
        ? { meta_array_items_omitted: metaResult.arrayItemsOmitted }
        : {}),
      // filter is omitted for entity features; restored for all other inferred types
      ...(rest.type !== 'entity' && filter !== undefined ? { filter } : {}),
    },
  };
}

function presentIndicator<T extends SearchKnowledgeIndicator>(
  catalog: SourceCatalog,
  indicator: T
): T {
  if (indicator.kind === 'feature') {
    const { feature } = indicator;
    return {
      ...indicator,
      feature: {
        ...feature,
        source_id: presentSlug(catalog, feature.source_id),
        sources: feature.sources.map((sourceId) => presentSlug(catalog, sourceId)),
        instances: feature.instances.map((instance) => ({
          ...instance,
          source_id: presentSlug(catalog, instance.source_id),
        })),
      },
    };
  }

  return {
    ...indicator,
    source_id: presentSlug(catalog, indicator.source_id),
  };
}

function storedSourceIdsOf(indicator: SearchKnowledgeIndicator): string[] {
  return indicator.kind === 'feature' ? indicator.feature.sources : [indicator.source_id];
}

/**
 * Sources owning the returned KIs. Grounding copies `view_name` from here into
 * `FROM`, so an unscoped search must still report them. Ids missing from the
 * catalog have no view to report and are skipped.
 */
function sourcesInResults(
  catalog: SourceCatalog,
  indicators: readonly SearchKnowledgeIndicator[]
): NightshiftSource[] {
  const storedIds = new Set(indicators.flatMap(storedSourceIdsOf));
  return [...storedIds].flatMap((storedId) => {
    const source = catalog.byId.get(storedId);
    return source ? [source] : [];
  });
}

export async function searchKnowledgeIndicatorsToolHandler({
  catalog,
  sources,
  kiClient,
  topologySnapshotClient,
  logger,
  params,
  view,
}: {
  catalog: SourceCatalog;
  /** Sources the caller resolved from slugs. Omitted when the search covers the whole space. */
  sources?: readonly NightshiftSource[];
  kiClient: KnowledgeIndicatorClient;
  topologySnapshotClient: Pick<TopologySnapshotClient, 'neighborhood'>;
  logger: Logger;
  params: SearchKnowledgeIndicatorsInput;
  view: KISearchView;
}): Promise<KISearchOutput> {
  let topologyExpansion: KISearchTopologyExpansion | null = null;

  const output = await searchKnowledgeIndicators({
    params,
    onFeatureFetchError: (sourceId, error) => {
      const errorMessage =
        error instanceof Error ? error.stack || error.message : String(error ?? 'Unknown error');
      logger.warn(`ki_search: failed to fetch features for source "${sourceId}": ${errorMessage}`);
    },
    getSourceIds: async () => [...catalog.byId.keys()],
    getSourceSlug: (sourceId) => catalog.byId.get(sourceId)?.slug,
    resolveTopologySeeds: async (seedIds, sourceIds) => {
      try {
        const neighborhood = await topologySnapshotClient.neighborhood(seedIds, sourceIds);
        topologyExpansion = { truncated: neighborhood.truncated };
        return {
          featureIds: neighborhood.featureIds,
          selectedFeatureUuids: neighborhood.selectedFeatureUuids,
        };
      } catch (error) {
        logger.warn(
          `ki_search: topology unavailable, expanding in memory: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return undefined;
      }
    },
    getFeatures: async (sourceId, { searchText, featureTypes, featureIds }) => {
      if (searchText) {
        return (await kiClient.findFeatures(sourceId, searchText, { featureTypes, featureIds }))
          .hits;
      }

      return (await kiClient.getFeatures(sourceId, { type: featureTypes, featureIds })).hits;
    },
    getQueries: async (sourceIds, { searchText, queryTypes, queryIds, ruleIds, ruleBacked }) => {
      const ruleUnbacked: RuleUnbackedFilter =
        ruleBacked === undefined ? 'include' : ruleBacked ? 'exclude' : 'only';
      const filters = { ruleUnbacked, queryTypes, queryIds, ruleIds };
      const links = searchText
        ? await kiClient.findQueries(sourceIds, searchText, filters)
        : await kiClient.getQueryLinks(sourceIds, filters);
      return links;
    },
    // No semantic search for visualizations yet: `search_text` narrows them by title and description.
    getVisualizations: async (sourceIds, { searchText, visualizationIds }) => {
      const links = await kiClient.getVisualizationLinks(sourceIds, { visualizationIds });
      const terms = searchText?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      return terms.length === 0
        ? links
        : links.filter(({ visualization: { title, description } }) => {
            const text = `${title} ${description}`.toLowerCase();
            return terms.some((term) => text.includes(term));
          });
    },
  });

  const envelope: KISearchEnvelope = {
    page: output.page,
    per_page: output.per_page,
    returned: output.returned,
    total: output.total,
    has_more: output.has_more,
    next_page: output.next_page,
    sources: (sources ?? sourcesInResults(catalog, output.knowledge_indicators)).map(toSourceRef),
    ...(params.feature_ids?.length ? { topology_expansion: topologyExpansion } : {}),
  };

  const knowledgeIndicators = output.knowledge_indicators.map((indicator) =>
    presentIndicator(catalog, indicator)
  );

  if (view === 'full') {
    return { ...envelope, view: 'full', knowledge_indicators: knowledgeIndicators };
  }

  return {
    ...envelope,
    view: 'compact',
    knowledge_indicators: knowledgeIndicators.map((ki) =>
      ki.kind === 'feature' ? toCompactFeatureKI(ki) : ki
    ),
  };
}
