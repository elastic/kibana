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
  rule_uuid: string;
  rule_id: string;
  source_updated_at: string;
  format_version: number;
  text: string;
  text_hash: string;
}

export interface RuleSearchPrebuiltAssetDocument {
  type: 'prebuilt_asset';
  rule_id: string;
  version: number;
  format_version: number;
  text: string;
  text_hash: string;
}

export const ruleSearchDocumentId = (spaceId: string, ruleUuid: string): string =>
  `rule:${spaceId}:${ruleUuid}`;

export const prebuiltAssetSearchDocumentId = (ruleId: string): string => `prebuilt_asset:${ruleId}`;

const MAPPINGS: MappingTypeMapping = {
  dynamic: 'strict',
  properties: {
    type: { type: 'keyword' },
    space_id: { type: 'keyword' },
    rule_uuid: { type: 'keyword' },
    rule_id: { type: 'keyword' },
    version: { type: 'integer' },
    source_updated_at: { type: 'date' },
    format_version: { type: 'integer' },
    text: {
      type: 'text',
      fields: {
        semantic: { type: 'semantic_text', inference_id: RULE_SEARCH_EMBEDDING_MODEL },
      },
    },
    text_hash: { type: 'keyword' },
  },
};

/** Returns true when this call created the index. */
export const ensureRuleSearchIndex = async (esClient: ElasticsearchClient): Promise<boolean> => {
  if (await esClient.indices.exists({ index: RULE_SEARCH_INDEX })) {
    return false;
  }
  try {
    await esClient.indices.create({
      index: RULE_SEARCH_INDEX,
      settings: { hidden: true, number_of_shards: 1, auto_expand_replicas: '0-1' },
      mappings: MAPPINGS,
    });
    return true;
  } catch (error) {
    if (error?.meta?.body?.error?.type !== 'resource_already_exists_exception') {
      throw error;
    }
    return false;
  }
};

export const deleteRuleSearchDocumentsNotIn = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  ruleUuids: readonly string[]
): Promise<number> => {
  const result = await esClient.deleteByQuery({
    index: RULE_SEARCH_INDEX,
    // The index does not exist before the first sync of any space.
    ignore_unavailable: true,
    query: {
      bool: {
        filter: [{ term: { type: 'rule' } }, { term: { space_id: spaceId } }],
        must_not: [{ terms: { rule_uuid: [...ruleUuids] } }],
      },
    },
    refresh: true,
    conflicts: 'proceed',
  });
  return result.deleted ?? 0;
};

export const deletePrebuiltAssetDocumentsNotIn = async (
  esClient: ElasticsearchClient,
  ruleIds: readonly string[],
  signal: AbortSignal
): Promise<number> => {
  const result = await esClient.deleteByQuery(
    {
      index: RULE_SEARCH_INDEX,
      query: {
        bool: {
          filter: [{ term: { type: 'prebuilt_asset' } }],
          must_not: [{ terms: { rule_id: [...ruleIds] } }],
        },
      },
      refresh: true,
      conflicts: 'proceed',
    },
    { signal }
  );
  return result.deleted ?? 0;
};
