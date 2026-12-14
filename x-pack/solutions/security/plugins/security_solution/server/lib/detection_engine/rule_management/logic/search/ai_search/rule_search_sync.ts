/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, uniqBy } from 'lodash';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { BulkOperationContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import { findRules } from '../find_rules';
import { buildRuleSearchDocument } from './rule_search_document';
import {
  RULE_SEARCH_INDEX,
  deleteRuleSearchDocumentsNotIn,
  ensureRuleSearchIndex,
  ruleSearchDocumentId,
  writeRuleSearchMarker,
} from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

const SYNC_PAGE_SIZE = 200;
const MAX_SAME_TIME_RULES = 10_000;

export interface SyncRuleSearchResult {
  rulesCompared: number;
  documentsWritten: number;
  documentsTimeUpdated: number;
  documentsDeleted: number;
  completed: boolean;
}

type DocumentVersion = Pick<RuleSearchRuleDocument, 'text_hash' | 'source_updated_at'>;

interface RuleVersion {
  id: string;
  updatedAt: string;
}

type BulkEntry =
  | { action: 'index'; id: string; document: RuleSearchRuleDocument }
  | { action: 'update'; id: string; sourceUpdatedAt: string };

const toRuleVersion = (rule: { id: string; updatedAt: Date }): RuleVersion => ({
  id: rule.id,
  updatedAt: new Date(rule.updatedAt).toISOString(),
});

/**
 * The rules client has no point in time, so the sort by `updatedAt` has no tiebreaker. When a
 * full page ends at the time `t`, the page also reads every rule updated at `t`, and the next
 * page starts after `t`.
 */
const readPage = async (
  rulesClient: RulesClient,
  spaceId: string,
  searchAfter: SortResults | undefined
): Promise<{ rules: RuleVersion[]; next?: SortResults }> => {
  const page = await findRules({
    rulesClient,
    filter: undefined,
    fields: ['updatedAt'],
    sortField: 'updatedAt',
    sortOrder: 'asc',
    page: 1,
    perPage: SYNC_PAGE_SIZE,
    searchAfter,
  });
  const rules = page.data.map(toRuleVersion);
  if (page.data.length < SYNC_PAGE_SIZE || !page.searchAfter) {
    return { rules };
  }

  const lastTime = new Date(page.searchAfter[0] as number | string).toISOString();
  const sameTime = await findRules({
    rulesClient,
    filter: `alert.attributes.updatedAt >= "${lastTime}" and alert.attributes.updatedAt <= "${lastTime}"`,
    fields: ['updatedAt'],
    sortField: undefined,
    sortOrder: undefined,
    page: 1,
    perPage: MAX_SAME_TIME_RULES,
  });
  if (sameTime.total > MAX_SAME_TIME_RULES) {
    throw new Error(
      `${sameTime.total} rules of space [${spaceId}] have the same update time ${lastTime}. The sync can read at most ${MAX_SAME_TIME_RULES}.`
    );
  }
  return {
    rules: uniqBy([...rules, ...sameTime.data.map(toRuleVersion)], 'id'),
    next: page.searchAfter,
  };
};

const buildBulkEntries = async (
  esClient: ElasticsearchClient,
  rulesClient: RulesClient,
  spaceId: string,
  rules: RuleVersion[]
): Promise<BulkEntry[]> => {
  const { docs } = await esClient.mget<DocumentVersion>({
    index: RULE_SEARCH_INDEX,
    ids: rules.map(({ id }) => ruleSearchDocumentId(spaceId, id)),
    _source: ['text_hash', 'source_updated_at'],
  });
  const existing = new Map<string, DocumentVersion>();
  for (const doc of docs) {
    if ('error' in doc) {
      throw new Error(`Could not read rule search document ${doc._id}: ${doc.error.reason}`);
    }
    if (doc.found && doc._source) {
      existing.set(doc._id, doc._source);
    }
  }

  const changedIds = rules
    .filter(
      ({ id, updatedAt }) =>
        existing.get(ruleSearchDocumentId(spaceId, id))?.source_updated_at !== updatedAt
    )
    .map(({ id }) => id);
  if (changedIds.length === 0) {
    return [];
  }

  const { data: changedRules } = await findRules({
    rulesClient,
    filter: undefined,
    ruleIds: changedIds,
    sortField: undefined,
    sortOrder: undefined,
    page: 1,
    perPage: changedIds.length,
  });
  return changedRules.map((rule): BulkEntry => {
    const document = buildRuleSearchDocument(spaceId, rule);
    const id = ruleSearchDocumentId(spaceId, rule.id);
    // The text is the same: Elasticsearch keeps the embedding, and no model is called.
    return existing.get(id)?.text_hash === document.text_hash
      ? { action: 'update', id, sourceUpdatedAt: document.source_updated_at }
      : { action: 'index', id, document };
  });
};

const writeBulkEntries = async (
  esClient: ElasticsearchClient,
  entries: BulkEntry[]
): Promise<void> => {
  if (entries.length === 0) {
    return;
  }
  const response = await esClient.bulk({
    index: RULE_SEARCH_INDEX,
    operations: entries.flatMap((entry): Array<BulkOperationContainer | object> =>
      entry.action === 'index'
        ? [{ index: { _id: entry.id } }, entry.document]
        : [{ update: { _id: entry.id } }, { doc: { source_updated_at: entry.sourceUpdatedAt } }]
    ),
  });
  const failures = response.items.flatMap((item) => {
    const outcome = item.index ?? item.update;
    return outcome?.error ? [`${outcome._id}: ${outcome.error.reason ?? outcome.error.type}`] : [];
  });
  if (failures.length > 0) {
    throw new Error(
      `Could not write ${failures.length} rule search documents: ${failures.slice(0, 5).join('; ')}`
    );
  }
};

export const syncRuleSearch = async ({
  spaceId,
  rulesClient,
  esClient,
  abortSignal,
  logger,
}: {
  spaceId: string;
  rulesClient: RulesClient;
  esClient: ElasticsearchClient;
  abortSignal?: AbortSignal;
  logger: Logger;
}): Promise<SyncRuleSearchResult> => {
  const ruleIds = new Set<string>();
  let documentsWritten = 0;
  let documentsTimeUpdated = 0;
  let documentsDeleted = 0;
  const result = (completed: boolean): SyncRuleSearchResult => ({
    rulesCompared: ruleIds.size,
    documentsWritten,
    documentsTimeUpdated,
    documentsDeleted,
    completed,
  });
  const stopped = (): SyncRuleSearchResult => {
    logger.warn(
      `AI search sync of space [${spaceId}] stopped after ${ruleIds.size} rules: the run timed out or was cancelled. The next run continues.`
    );
    return result(false);
  };

  await ensureRuleSearchIndex(esClient);
  let searchAfter: SortResults | undefined;
  do {
    if (abortSignal?.aborted) {
      return stopped();
    }
    const page = await readPage(rulesClient, spaceId, searchAfter);
    for (const batch of chunk(page.rules, SYNC_PAGE_SIZE)) {
      if (abortSignal?.aborted) {
        return stopped();
      }
      const entries = await buildBulkEntries(esClient, rulesClient, spaceId, batch);
      await writeBulkEntries(esClient, entries);
      const written = entries.filter(({ action }) => action === 'index').length;
      documentsWritten += written;
      documentsTimeUpdated += entries.length - written;
      for (const { id } of batch) {
        ruleIds.add(id);
      }
    }
    searchAfter = page.next;
  } while (searchAfter);
  if (abortSignal?.aborted) {
    return stopped();
  }

  documentsDeleted = await deleteRuleSearchDocumentsNotIn(esClient, spaceId, [...ruleIds]);
  await writeRuleSearchMarker(esClient, spaceId, true);
  return result(true);
};
