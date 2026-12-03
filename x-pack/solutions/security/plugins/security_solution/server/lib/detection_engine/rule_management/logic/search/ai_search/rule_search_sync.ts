/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { BulkOperationContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import { RULE_AI_SEARCH_MAX_EVENT_RULE_IDS } from '../../../../../../../common/detection_engine/rule_management/ai_search';
import { findRules } from '../find_rules';
import { buildRuleSearchDocument } from './rule_search_document';
import {
  RULE_SEARCH_INDEX,
  ensureRuleSearchIndex,
  ruleSearchDocumentId,
  writeRuleSearchMarker,
} from './rule_search_index';
import type { RuleSearchModels, RuleSearchRuleDocument } from './rule_search_index';

/** Rules loaded and written in one batch. */
const BATCH_SIZE = RULE_AI_SEARCH_MAX_EVENT_RULE_IDS;
const DOCUMENTS_PAGE_SIZE = 5_000;
/** The rules client reads at most this many rules in one request. */
const MAX_RULES_IN_SPACE = 10_000;

export interface SyncRuleSearchIndexParams {
  spaceId: string;
  /** 1 to 100 saved object ids: sync these rules only. None: compare all rules of the space. */
  ruleIds?: readonly string[];
  /** Reads rule content with the identity of the run. */
  rulesClient: RulesClient;
  /** Writes the index as the internal user. */
  esClient: ElasticsearchClient;
  models: RuleSearchModels;
}

export interface SyncRuleSearchIndexResult {
  mode: 'rules' | 'full';
  /** Full documents written: each one is a model call. */
  written: number;
  /** Documents whose text did not change: only `source_updated_at` was updated, no model call. */
  timestampOnly: number;
  deleted: number;
  unchanged: number;
}

type DocumentVersion = Pick<RuleSearchRuleDocument, 'text_hash' | 'source_updated_at'>;

const writeBatch = async (
  { spaceId, rulesClient, esClient }: SyncRuleSearchIndexParams,
  ruleIds: string[],
  result: SyncRuleSearchIndexResult
): Promise<void> => {
  const [{ data: rules }, { docs }] = await Promise.all([
    findRules({
      rulesClient,
      filter: undefined,
      ruleIds,
      page: 1,
      perPage: ruleIds.length,
      sortField: undefined,
      sortOrder: undefined,
    }),
    esClient.mget<DocumentVersion>({
      index: RULE_SEARCH_INDEX,
      ids: ruleIds.map((ruleId) => ruleSearchDocumentId(spaceId, ruleId)),
      _source: ['text_hash', 'source_updated_at'],
    }),
  ]);
  const rulesById = new Map(rules.map((rule) => [rule.id, rule]));
  const existing = new Map<string, DocumentVersion>();
  for (const doc of docs) {
    if ('error' in doc) {
      throw new Error(`Could not read rule search document ${doc._id}: ${doc.error.reason}`);
    }
    if (doc.found && doc._source) {
      existing.set(doc._id, doc._source);
    }
  }

  const operations: Array<
    BulkOperationContainer | RuleSearchRuleDocument | { doc: Partial<RuleSearchRuleDocument> }
  > = [];
  for (const ruleId of ruleIds) {
    const id = ruleSearchDocumentId(spaceId, ruleId);
    const previous = existing.get(id);
    const rule = rulesById.get(ruleId);
    if (!rule) {
      if (previous) {
        operations.push({ delete: { _id: id } });
      }
    } else {
      const document = buildRuleSearchDocument(spaceId, rule);
      if (previous?.text_hash !== document.text_hash) {
        operations.push({ index: { _id: id } }, document);
      } else if (previous.source_updated_at !== document.source_updated_at) {
        // The text is the same: a partial update that does not send the text, so no model call.
        operations.push(
          { update: { _id: id } },
          { doc: { source_updated_at: document.source_updated_at } }
        );
      } else {
        result.unchanged += 1;
      }
    }
  }
  await runBulk(esClient, operations, result);
};

const runBulk = async (
  esClient: ElasticsearchClient,
  operations: Array<BulkOperationContainer | object>,
  result: SyncRuleSearchIndexResult
): Promise<void> => {
  if (operations.length === 0) {
    return;
  }
  const response = await esClient.bulk({ index: RULE_SEARCH_INDEX, operations });
  const failures: string[] = [];
  for (const item of response.items) {
    const [[action, outcome]] = Object.entries(item);
    if (outcome.error) {
      // A delete of a document that is already gone is not a failure.
      if (!(action === 'delete' && outcome.status === 404)) {
        failures.push(`${outcome._id} (${action}): ${outcome.error.reason ?? outcome.error.type}`);
      }
    } else if (action === 'index') {
      result.written += 1;
    } else if (action === 'update') {
      result.timestampOnly += 1;
    } else if (action === 'delete') {
      result.deleted += 1;
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Could not write ${failures.length} rule search documents: ${failures.slice(0, 5).join('; ')}`
    );
  }
};

/** Id and `updatedAt` of each rule of the space, from one request that returns only these fields. */
const listRuleVersions = async (rulesClient: RulesClient): Promise<Map<string, string>> => {
  const { data, total } = await findRules({
    rulesClient,
    filter: undefined,
    fields: ['updatedAt'],
    page: 1,
    perPage: MAX_RULES_IN_SPACE,
    sortField: undefined,
    sortOrder: undefined,
  });
  if (total > MAX_RULES_IN_SPACE) {
    throw new Error(
      `The space has ${total} rules. AI search supports spaces with at most ${MAX_RULES_IN_SPACE} rules.`
    );
  }
  return new Map(data.map((rule) => [rule.id, new Date(rule.updatedAt).toISOString()]));
};

/** Rule id and `source_updated_at` of each document of the space. */
const listDocumentVersions = async (
  esClient: ElasticsearchClient,
  spaceId: string
): Promise<Map<string, string>> => {
  const versions = new Map<string, string>();
  let searchAfter: SortResults | undefined;
  do {
    const page = await esClient.search<
      Pick<RuleSearchRuleDocument, 'rule_id' | 'source_updated_at'>
    >({
      index: RULE_SEARCH_INDEX,
      size: DOCUMENTS_PAGE_SIZE,
      _source: ['rule_id', 'source_updated_at'],
      sort: [{ rule_id: 'asc' }],
      query: { bool: { filter: [{ term: { type: 'rule' } }, { term: { space_id: spaceId } }] } },
      ...(searchAfter ? { search_after: searchAfter } : {}),
    });
    const { hits } = page.hits;
    for (const { _source: source } of hits) {
      if (source) {
        versions.set(source.rule_id, source.source_updated_at);
      }
    }
    searchAfter = hits.length === DOCUMENTS_PAGE_SIZE ? hits[hits.length - 1].sort : undefined;
  } while (searchAfter);
  return versions;
};

/**
 * Syncs the search index of one space.
 * - With rule ids: loads these rules and writes or deletes their documents.
 * - With no ids: compares the `updatedAt` of each rule of the space with the documents, writes the
 *   rules that are new or changed, deletes documents with no rule, and writes the time into the
 *   marker of the space.
 * A rule whose text did not change gets a partial update of `source_updated_at` only.
 */
export const syncRuleSearchIndex = async (
  params: SyncRuleSearchIndexParams
): Promise<SyncRuleSearchIndexResult> => {
  const { spaceId, ruleIds, rulesClient, esClient, models } = params;
  await ensureRuleSearchIndex(esClient, models);

  if (ruleIds && ruleIds.length > 0) {
    const result: SyncRuleSearchIndexResult = {
      mode: 'rules',
      written: 0,
      timestampOnly: 0,
      deleted: 0,
      unchanged: 0,
    };
    for (const batch of chunk([...new Set(ruleIds)], BATCH_SIZE)) {
      await writeBatch(params, batch, result);
    }
    return result;
  }

  const result: SyncRuleSearchIndexResult = {
    mode: 'full',
    written: 0,
    timestampOnly: 0,
    deleted: 0,
    unchanged: 0,
  };
  const [rules, documents] = await Promise.all([
    listRuleVersions(rulesClient),
    listDocumentVersions(esClient, spaceId),
  ]);
  const changed = [...rules]
    .filter(([ruleId, updatedAt]) => documents.get(ruleId) !== updatedAt)
    .map(([ruleId]) => ruleId);
  result.unchanged = rules.size - changed.length;
  for (const batch of chunk(changed, BATCH_SIZE)) {
    await writeBatch(params, batch, result);
  }

  const orphaned = [...documents.keys()].filter((ruleId) => !rules.has(ruleId));
  for (const batch of chunk(orphaned, DOCUMENTS_PAGE_SIZE)) {
    await runBulk(
      esClient,
      batch.map((ruleId) => ({ delete: { _id: ruleSearchDocumentId(spaceId, ruleId) } })),
      result
    );
  }

  await writeRuleSearchMarker(esClient, {
    type: 'marker',
    space_id: spaceId,
    first_copy_complete: true,
    last_compare_at: new Date().toISOString(),
  });
  return result;
};
