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

export interface SyncRuleSearchParams {
  spaceId: string;
  rulesClient: RulesClient;
  esClient: ElasticsearchClient;
  abortSignal?: AbortSignal;
  logger: Logger;
}

export interface SyncRuleSearchResult {
  rulesCompared: number;
  documentsWritten: number;
  documentsTimeUpdated: number;
  documentsDeleted: number;
  completed: boolean;
}

const SYNC_STOPPED = Symbol('syncStopped');

type DocumentVersion = Pick<RuleSearchRuleDocument, 'text_hash' | 'source_updated_at'>;

interface RuleVersion {
  id: string;
  updatedAt: string;
}

type BulkEntry =
  | { action: 'index'; id: string; document: RuleSearchRuleDocument }
  | { action: 'update'; id: string; sourceUpdatedAt: string };

const toIsoString = (value: Date | string | number): string => new Date(value).toISOString();

class RuleSearchSync {
  private readonly result: SyncRuleSearchResult = {
    rulesCompared: 0,
    documentsWritten: 0,
    documentsTimeUpdated: 0,
    documentsDeleted: 0,
    completed: false,
  };
  private readonly ruleIds = new Set<string>();

  constructor(private readonly params: SyncRuleSearchParams) {}

  private throwIfAborted(): void {
    if (this.params.abortSignal?.aborted) {
      throw new Error('the run timed out or was cancelled', { cause: SYNC_STOPPED });
    }
  }

  public async run(): Promise<SyncRuleSearchResult> {
    const { esClient, spaceId, logger } = this.params;
    await ensureRuleSearchIndex(esClient);
    try {
      let searchAfter: SortResults | undefined;
      do {
        this.throwIfAborted();
        const page = await this.readPage(searchAfter);
        await this.syncRules(page.rules);
        searchAfter = page.next;
      } while (searchAfter);
      this.throwIfAborted();
    } catch (error) {
      if (error instanceof Error && error.cause === SYNC_STOPPED) {
        logger.warn(
          `AI search sync of space [${spaceId}] stopped after ${this.ruleIds.size} rules: ${error.message}. The next run continues.`
        );
        return this.result;
      }
      throw error;
    }

    this.result.rulesCompared = this.ruleIds.size;
    this.result.documentsDeleted = await deleteRuleSearchDocumentsNotIn(esClient, spaceId, [
      ...this.ruleIds,
    ]);
    await writeRuleSearchMarker(esClient, {
      type: 'marker',
      space_id: spaceId,
      first_sync_complete: true,
    });
    this.result.completed = true;
    return this.result;
  }

  /**
   * The rules client has no point in time, so the sort by `updatedAt` has no tiebreaker. When a
   * full page ends at the time `t`, the page also reads every rule updated at `t`, and the next
   * page starts after `t`.
   */
  private async readPage(
    searchAfter: SortResults | undefined
  ): Promise<{ rules: RuleVersion[]; next?: SortResults }> {
    const { rulesClient } = this.params;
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
    const rules = page.data.map((rule) => ({
      id: rule.id,
      updatedAt: toIsoString(rule.updatedAt),
    }));
    const read = page.data.length + (page.errors?.length ?? 0);
    if (read < SYNC_PAGE_SIZE || !page.searchAfter) {
      return { rules };
    }

    const lastTime = toIsoString(page.searchAfter[0] as number | string);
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
        `${sameTime.total} rules of space [${this.params.spaceId}] have the same update time ${lastTime}. The sync can read at most ${MAX_SAME_TIME_RULES}.`
      );
    }
    const sameTimeRules = sameTime.data.map((rule) => ({
      id: rule.id,
      updatedAt: toIsoString(rule.updatedAt),
    }));
    return { rules: uniqBy([...rules, ...sameTimeRules], 'id'), next: page.searchAfter };
  }

  private async syncRules(rules: RuleVersion[]): Promise<void> {
    for (const batch of chunk(rules, SYNC_PAGE_SIZE)) {
      this.throwIfAborted();
      await this.syncBatch(batch);
      for (const { id } of batch) {
        this.ruleIds.add(id);
      }
    }
  }

  private async syncBatch(rules: RuleVersion[]): Promise<void> {
    const { esClient, rulesClient, spaceId } = this.params;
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
      return;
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
    const entries: BulkEntry[] = [];
    for (const rule of changedRules) {
      const document = buildRuleSearchDocument(spaceId, rule);
      const id = ruleSearchDocumentId(spaceId, rule.id);
      if (existing.get(id)?.text_hash !== document.text_hash) {
        entries.push({ action: 'index', id, document });
      } else {
        // The text is the same: Elasticsearch keeps the embedding, and no model is called.
        entries.push({ action: 'update', id, sourceUpdatedAt: document.source_updated_at });
      }
    }
    await this.write(entries);
  }

  private async write(batch: BulkEntry[]): Promise<void> {
    if (batch.length === 0) {
      return;
    }
    const response = await this.params.esClient.bulk({
      index: RULE_SEARCH_INDEX,
      operations: batch.flatMap((entry): Array<BulkOperationContainer | object> =>
        entry.action === 'index'
          ? [{ index: { _id: entry.id } }, entry.document]
          : [{ update: { _id: entry.id } }, { doc: { source_updated_at: entry.sourceUpdatedAt } }]
      ),
    });

    const failures: string[] = [];
    response.items.forEach((item, index) => {
      const outcome = item.index ?? item.update;
      if (!outcome?.error) {
        if (batch[index].action === 'index') {
          this.result.documentsWritten += 1;
        } else {
          this.result.documentsTimeUpdated += 1;
        }
      } else {
        failures.push(`${outcome._id}: ${outcome.error.reason ?? outcome.error.type}`);
      }
    });
    if (failures.length > 0) {
      throw new Error(
        `Could not write ${failures.length} rule search documents: ${failures
          .slice(0, 5)
          .join('; ')}`
      );
    }
  }
}

export const syncRuleSearch = (params: SyncRuleSearchParams): Promise<SyncRuleSearchResult> =>
  new RuleSearchSync(params).run();
