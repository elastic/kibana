/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';

/**
 * One index for all spaces. Kibana writes and reads it as the internal user. It gives only the
 * order of rules: the rules client decides which rules exist, the filters and the permissions.
 */
export const RULE_SEARCH_INDEX = '.kibana_security_rule_search';

export type RuleSearchDocumentType = 'rule' | 'marker';

/** One document for each rule, `_id` = space id + rule saved object id. */
export interface RuleSearchRuleDocument {
  type: 'rule';
  space_id: string;
  /** The saved object id of the rule. */
  rule_id: string;
  /** The `alert.updatedAt` attribute of the rule when the document was written. */
  source_updated_at: string;
  name: string;
  /** Searched by meaning. */
  text: string;
  /** The same text, searched by words and read by the reranker. */
  text_words: string;
  text_hash: string;
}

/** One marker document for each space. */
export interface RuleSearchMarkerDocument {
  type: 'marker';
  space_id: string;
  first_copy_complete: boolean;
  last_compare_at?: string;
}

export const ruleSearchDocumentId = (spaceId: string, ruleId: string): string =>
  `${spaceId}:${ruleId}`;

export const ruleSearchMarkerId = (spaceId: string): string => `marker:${spaceId}`;

/**
 * A rule stays when its reranker score reaches both an absolute minimum and a share of the best
 * score: `score >= max(min, relative × best)`. The scale depends on the model and on the number of
 * candidates, so calibrate both values again when either changes.
 */
export interface RuleSearchScoreCut {
  min: number;
  relative: number;
  /** The reranker returns logits: map them to 0..1 with a sigmoid before the cut. */
  sigmoid?: boolean;
}

export interface RuleSearchModels {
  embedding: string;
  rerank: string;
  scoreCut: RuleSearchScoreCut;
}

/**
 * The pinned models on Elastic Inference Service. A later default model would put new vectors next
 * to old ones on another scale, and ranking would break without an error.
 */
const EIS_MODELS: RuleSearchModels = {
  embedding: '.jina-embeddings-v5-text-small',
  rerank: '.jina-reranker-v3.5',
  // Values of the semantic search experiment, for 50 candidates: text with no answer among the
  // rules scores 0.87 to 1.11 at best, relevant rules up to about 1.5.
  scoreCut: { min: 1.0, relative: 0.6 },
};

/**
 * LOCAL CHECKS ONLY. A local Elasticsearch has no Elastic Inference Service. When Kibana runs in
 * dev mode and the EIS models are missing, these built-in models take their place. This is the
 * only place that knows about them. Search quality with them is not representative.
 * `.rerank-v1` returns logits: on 20 rules, text with no answer scored -9 at best, relevant
 * rules -0.6 to 3.1, other rules below -4. After the sigmoid, a minimum of 0.1 separates them.
 */
const LOCAL_DEV_FALLBACK_MODELS: RuleSearchModels = {
  embedding: '.multilingual-e5-small-elasticsearch',
  rerank: '.rerank-v1-elasticsearch',
  scoreCut: { min: 0.1, relative: 0.6, sigmoid: true },
};

const MODELS_CACHE_TTL_MS = 60_000;
const modelsCache = new Map<'models', { at: number; models: RuleSearchModels | undefined }>();

const endpointExists = async (esClient: ElasticsearchClient, inferenceId: string) => {
  try {
    // Reads the endpoint definition only: it never starts a model.
    await esClient.inference.get({ inference_id: inferenceId });
    return true;
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return false;
    }
    throw error;
  }
};

const bothExist = async (esClient: ElasticsearchClient, models: RuleSearchModels) => {
  const [embedding, rerank] = await Promise.all([
    endpointExists(esClient, models.embedding),
    endpointExists(esClient, models.rerank),
  ]);
  return embedding && rerank;
};

/**
 * The models this cluster has, or `undefined` when either endpoint is missing. The answer is
 * cached for 60 seconds.
 */
export const getRuleSearchModels = async (
  esClient: ElasticsearchClient,
  { allowLocalDevFallback }: { allowLocalDevFallback: boolean }
): Promise<RuleSearchModels | undefined> => {
  const cached = modelsCache.get('models');
  if (cached && Date.now() - cached.at < MODELS_CACHE_TTL_MS) {
    return cached.models;
  }
  let models: RuleSearchModels | undefined;
  if (await bothExist(esClient, EIS_MODELS)) {
    models = EIS_MODELS;
  } else if (allowLocalDevFallback && (await bothExist(esClient, LOCAL_DEV_FALLBACK_MODELS))) {
    models = LOCAL_DEV_FALLBACK_MODELS;
  }
  modelsCache.set('models', { at: Date.now(), models });
  return models;
};

const buildMappings = (embeddingId: string): MappingTypeMapping => ({
  dynamic: 'strict',
  _meta: { embedding_inference_id: embeddingId },
  properties: {
    type: { type: 'keyword' },
    space_id: { type: 'keyword' },
    rule_id: { type: 'keyword' },
    source_updated_at: { type: 'date' },
    name: { type: 'text', index_prefixes: {} },
    text: { type: 'semantic_text', inference_id: embeddingId },
    text_words: { type: 'text', index_prefixes: {} },
    text_hash: { type: 'keyword' },
    first_copy_complete: { type: 'boolean' },
    last_compare_at: { type: 'date' },
  },
});

/** Creates the index when it does not exist. Two runs can create it at the same time. */
export const ensureRuleSearchIndex = async (
  esClient: ElasticsearchClient,
  models: RuleSearchModels
): Promise<void> => {
  if (await esClient.indices.exists({ index: RULE_SEARCH_INDEX })) {
    return;
  }
  try {
    await esClient.indices.create({
      index: RULE_SEARCH_INDEX,
      settings: { hidden: true, number_of_shards: 1, auto_expand_replicas: '0-1' },
      mappings: buildMappings(models.embedding),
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

export const writeRuleSearchMarker = async (
  esClient: ElasticsearchClient,
  marker: RuleSearchMarkerDocument
): Promise<void> => {
  await esClient.index({
    index: RULE_SEARCH_INDEX,
    id: ruleSearchMarkerId(marker.space_id),
    document: marker,
    refresh: 'wait_for',
  });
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

/** Deletes every document of the space, the marker too. */
export const deleteRuleSearchSpace = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<void> => {
  if (!(await esClient.indices.exists({ index: RULE_SEARCH_INDEX }))) {
    return;
  }
  await esClient.deleteByQuery({
    index: RULE_SEARCH_INDEX,
    query: { term: { space_id: spaceId } },
    refresh: true,
    conflicts: 'proceed',
  });
};
