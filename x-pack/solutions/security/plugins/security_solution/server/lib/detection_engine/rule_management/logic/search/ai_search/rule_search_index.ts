/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';

/**
 * The index gives only the order of the rules. The rules client decides which rules exist and
 * which ones the user can see.
 */
export const RULE_SEARCH_INDEX = '.kibana_security_rule_search';

/** The model of `text.semantic` cannot change in an existing index. */
export const RULE_SEARCH_EMBEDDING_MODEL = '.jina-embeddings-v5-text-small';
/** A new rerank model needs a new minimum best score in `search_rules_with_ai.ts`. */
export const RULE_SEARCH_RERANK_MODEL = '.jina-reranker-v3.5';

export interface RuleSearchRuleDocument {
  type: 'rule';
  space_id: string;
  /** The saved object id of the rule. */
  rule_id: string;
  source_updated_at: string;
  text: string;
  text_hash: string;
}

export interface RuleSearchMarkerDocument {
  type: 'marker';
  space_id: string;
  first_sync_complete: boolean;
}

export const ruleSearchDocumentId = (spaceId: string, ruleId: string): string =>
  `rule:${spaceId}:${ruleId}`;

const ruleSearchMarkerId = (spaceId: string): string => `marker:${spaceId}`;

/** Bump on each mapping change. Only add fields: `putMapping` cannot change or remove a field. */
const MAPPINGS_VERSION = 1;

const MAPPINGS: MappingTypeMapping = {
  _meta: { version: MAPPINGS_VERSION },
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
  },
};

export const ensureRuleSearchIndex = async (esClient: ElasticsearchClient): Promise<void> => {
  if (await esClient.indices.exists({ index: RULE_SEARCH_INDEX })) {
    const { [RULE_SEARCH_INDEX]: current } = await esClient.indices.getMapping({
      index: RULE_SEARCH_INDEX,
    });
    if (current?.mappings._meta?.version !== MAPPINGS_VERSION) {
      await esClient.indices.putMapping({ index: RULE_SEARCH_INDEX, ...MAPPINGS });
    }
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
    const { _source: marker } = await esClient.get<RuleSearchMarkerDocument>({
      index: RULE_SEARCH_INDEX,
      id: ruleSearchMarkerId(spaceId),
    });
    return marker;
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return undefined;
    }
    throw error;
  }
};

export const writeRuleSearchMarker = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  firstSyncComplete: boolean
): Promise<void> => {
  const marker: RuleSearchMarkerDocument = {
    type: 'marker',
    space_id: spaceId,
    first_sync_complete: firstSyncComplete,
  };
  await esClient.index({
    index: RULE_SEARCH_INDEX,
    id: ruleSearchMarkerId(spaceId),
    document: marker,
    refresh: 'wait_for',
  });
};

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
