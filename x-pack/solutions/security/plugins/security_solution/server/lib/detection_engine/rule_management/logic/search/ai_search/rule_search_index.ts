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

/** The model of `text.semantic` cannot change in an existing index: a new model needs a Rebuild. */
export const RULE_SEARCH_EMBEDDING_MODEL = '.jina-embeddings-v5-text-small';
/** A new rerank model needs a new minimum best score in `rule_search_query.ts`. */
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
  last_sync_at?: string;
}

export const ruleSearchDocumentId = (spaceId: string, ruleId: string): string =>
  `rule:${spaceId}:${ruleId}`;

const ruleSearchMarkerId = (spaceId: string): string => `marker:${spaceId}`;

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

export type RuleSearchMarkerVersion = { seqNo: number; primaryTerm: number } | null;

export const readRuleSearchMarker = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<{ marker?: RuleSearchMarkerDocument; version: RuleSearchMarkerVersion }> => {
  try {
    const {
      _source: marker,
      _seq_no: seqNo,
      _primary_term: primaryTerm,
    } = await esClient.get<RuleSearchMarkerDocument>({
      index: RULE_SEARCH_INDEX,
      id: ruleSearchMarkerId(spaceId),
    });
    return {
      marker,
      version: seqNo !== undefined && primaryTerm !== undefined ? { seqNo, primaryTerm } : null,
    };
  } catch (error) {
    if (error?.meta?.statusCode === 404) {
      return { version: null };
    }
    throw error;
  }
};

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
