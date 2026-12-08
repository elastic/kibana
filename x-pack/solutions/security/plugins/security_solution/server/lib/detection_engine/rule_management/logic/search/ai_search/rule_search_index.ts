/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';

/**
 * One index for all spaces. Kibana writes and reads it as `kibana_system`. It gives only the order
 * of the rules: the rules client decides which rules exist, the filters and the permissions.
 */
export const RULE_SEARCH_INDEX = '.kibana_security_rule_search';

/**
 * The models on the Elastic Inference Service. A change of the embedding model needs a Rebuild of
 * each space, because the model of `text.semantic` cannot change in an existing index.
 */
export const RULE_SEARCH_EMBEDDING_MODEL = '.jina-embeddings-v5-text-small';
export const RULE_SEARCH_RERANK_MODEL = '.jina-reranker-v3.5';

/**
 * A rule stays when its reranker score is at least `max(min, relative × best score)`. Each
 * reranker has its own score range, so a new reranker needs new values. With
 * `.jina-reranker-v3.5`, the best relevant rule scored 0.34 to 0.58, and the best rule of a query
 * that matches no rule scored -0.15 to 0.14.
 */
export const RULE_SEARCH_SCORE_CUT = { min: 0.15, relative: 0.6 } as const;

/** One document for each rule in each space, `_id` = `rule:<space id>:<rule id>`. */
export interface RuleSearchRuleDocument {
  type: 'rule';
  space_id: string;
  /** The saved object id of the rule. */
  rule_id: string;
  /** The `updatedAt` of the rule at the last sync. */
  source_updated_at: string;
  /** Full-text search reads `text`, vector search reads its `text.semantic` subfield. */
  text: string;
  text_hash: string;
}

/** One marker document for each space: the sync state of the space. */
export interface RuleSearchMarkerDocument {
  type: 'marker';
  space_id: string;
  first_sync_complete: boolean;
  last_sync_at?: string;
}

/** Space ids cannot contain `:`, so a rule document id never equals a marker id. */
export const ruleSearchDocumentId = (spaceId: string, ruleId: string): string =>
  `rule:${spaceId}:${ruleId}`;

export const ruleSearchMarkerId = (spaceId: string): string => `marker:${spaceId}`;

const MODELS_CACHE_TTL_MS = 60_000;
let modelsCache: { at: number; available: boolean } | undefined;

const endpointExists = async (esClient: ElasticsearchClient, inferenceId: string) => {
  try {
    // Reads the endpoint definition only: it does not call the model.
    await esClient.inference.get({ inference_id: inferenceId });
    return true;
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return false;
    }
    throw error;
  }
};

const getCachedModelsAvailable = (): boolean | undefined =>
  modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS
    ? modelsCache.available
    : undefined;

const setCachedModelsAvailable = (available: boolean): void => {
  modelsCache = { at: Date.now(), available };
};

/** Whether the cluster has both models. The answer is cached for 60 seconds. */
export const areRuleSearchModelsAvailable = async (
  esClient: ElasticsearchClient
): Promise<boolean> => {
  const cached = getCachedModelsAvailable();
  if (cached !== undefined) {
    return cached;
  }
  const [embedding, rerank] = await Promise.all([
    endpointExists(esClient, RULE_SEARCH_EMBEDDING_MODEL),
    endpointExists(esClient, RULE_SEARCH_RERANK_MODEL),
  ]);
  const available = embedding && rerank;
  setCachedModelsAvailable(available);
  return available;
};

const MAPPINGS: MappingTypeMapping = {
  dynamic: 'strict',
  properties: {
    type: { type: 'keyword' },
    space_id: { type: 'keyword' },
    rule_id: { type: 'keyword' },
    source_updated_at: { type: 'date' },
    text: {
      type: 'text',
      fields: {
        semantic: { type: 'semantic_text', inference_id: RULE_SEARCH_EMBEDDING_MODEL },
      },
    },
    text_hash: { type: 'keyword' },
    first_sync_complete: { type: 'boolean' },
    last_sync_at: { type: 'date' },
  },
};

/** Creates the index when it does not exist. Two runs in two spaces can create it at once. */
export const ensureRuleSearchIndex = async (esClient: ElasticsearchClient): Promise<void> => {
  if (await esClient.indices.exists({ index: RULE_SEARCH_INDEX })) {
    return;
  }
  try {
    await esClient.indices.create({
      index: RULE_SEARCH_INDEX,
      settings: { hidden: true, number_of_shards: 1, auto_expand_replicas: '0-1' },
      mappings: MAPPINGS,
    });
  } catch (error) {
    if (error?.meta?.body?.error?.type !== 'resource_already_exists_exception') {
      throw error;
    }
  }
};

export const readRuleSearchMarker = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<RuleSearchMarkerDocument | undefined> => {
  try {
    const result = await esClient.get<RuleSearchMarkerDocument>({
      index: RULE_SEARCH_INDEX,
      id: ruleSearchMarkerId(spaceId),
    });
    return result._source;
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return undefined;
    }
    throw error;
  }
};

/** The version of a marker document. `null` means that the space has no marker. */
export type RuleSearchMarkerVersion = { seqNo: number; primaryTerm: number } | null;

export const readRuleSearchMarkerVersion = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<RuleSearchMarkerVersion> => {
  try {
    const result = await esClient.get({
      index: RULE_SEARCH_INDEX,
      id: ruleSearchMarkerId(spaceId),
      _source: false,
    });
    return result._seq_no !== undefined && result._primary_term !== undefined
      ? { seqNo: result._seq_no, primaryTerm: result._primary_term }
      : null;
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return null;
    }
    throw error;
  }
};

/**
 * Writes the marker of the space. With `expected`, the write happens only when the marker still
 * has that version, and returns false when another write changed it first.
 */
export const writeRuleSearchMarker = async (
  esClient: ElasticsearchClient,
  marker: RuleSearchMarkerDocument,
  expected?: RuleSearchMarkerVersion
): Promise<boolean> => {
  try {
    await esClient.index({
      index: RULE_SEARCH_INDEX,
      id: ruleSearchMarkerId(marker.space_id),
      document: marker,
      refresh: 'wait_for',
      ...(expected === null ? { op_type: 'create' as const } : {}),
      ...(expected ? { if_seq_no: expected.seqNo, if_primary_term: expected.primaryTerm } : {}),
    });
    return true;
  } catch (error) {
    if (expected !== undefined && error?.meta?.statusCode === 409) {
      return false;
    }
    throw error;
  }
};

/** The number of rule documents of the space. */
export const countRuleSearchDocuments = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<number> => {
  const result = await esClient.count({
    index: RULE_SEARCH_INDEX,
    ignore_unavailable: true,
    query: { bool: { filter: [{ term: { type: 'rule' } }, { term: { space_id: spaceId } }] } },
  });
  return result.count;
};

/** Deletes every document of the space, the marker too, in one request. */
export const deleteRuleSearchSpace = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<void> => {
  await esClient.deleteByQuery({
    index: RULE_SEARCH_INDEX,
    query: { term: { space_id: spaceId } },
    refresh: true,
    conflicts: 'proceed',
  });
};

/** Deletes the rule documents of the space whose rule is not in `ruleIds`. */
export const deleteRuleSearchDocumentsNotIn = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  ruleIds: readonly string[]
): Promise<number> => {
  const result = await esClient.deleteByQuery({
    index: RULE_SEARCH_INDEX,
    query: {
      bool: {
        filter: [{ term: { type: 'rule' } }, { term: { space_id: spaceId } }],
        must_not: [{ terms: { rule_id: [...ruleIds] } }],
      },
    },
    refresh: true,
    conflicts: 'proceed',
  });
  return result.deleted ?? 0;
};
