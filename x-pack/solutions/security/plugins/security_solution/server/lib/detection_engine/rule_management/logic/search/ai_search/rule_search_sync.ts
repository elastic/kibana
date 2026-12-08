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
  deleteRuleSearchSpace,
  ensureRuleSearchIndex,
  ruleSearchDocumentId,
  writeRuleSearchMarker,
} from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

/** Rules read, compared and written in one page. */
export const SYNC_PAGE_SIZE = 200;
/** Rules with the same `updatedAt` that one run can read. A larger group fails the run. */
const MAX_SAME_TIME_RULES = 10_000;
/** Retries of a page after a 429 error, before the run fails. */
const RATE_LIMIT_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 60_000;

export interface SyncRuleSearchParams {
  spaceId: string;
  /** Reads the rules as the service account of the workflow. */
  rulesClient: RulesClient;
  /** Writes the index as `kibana_system`. */
  esClient: ElasticsearchClient;
  /** Delete the documents and the marker of the space first, so every rule is embedded again. */
  rebuild: boolean;
  /** Set when the run times out. The sync stops before the next page. */
  abortSignal?: AbortSignal;
  logger: Logger;
  /** Waits before a retry. Tests replace it. */
  sleep?: (ms: number) => Promise<void>;
}

export interface SyncRuleSearchResult {
  rulesCompared: number;
  documentsWritten: number;
  documentsTouched: number;
  documentsDeleted: number;
  /** False when the run stopped between two pages: no delete and no marker write happened. */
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

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const toIsoString = (value: Date | string | number): string => new Date(value).toISOString();

const getStatusCode = (error: unknown): number | undefined =>
  (error as { meta?: { statusCode?: number } })?.meta?.statusCode;

/** `Retry-After` in seconds or as an HTTP date, in milliseconds. */
const parseRetryAfterMs = (error: unknown): number | undefined => {
  const headers = (error as { meta?: { headers?: Record<string, string | string[]> } })?.meta
    ?.headers;
  const raw = headers?.['retry-after'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

/** Exponential backoff with full jitter, and never shorter than `Retry-After`. */
const getRetryDelayMs = (attempt: number, retryAfterMs: number | undefined): number => {
  const backoff = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** attempt);
  const jittered = backoff / 2 + Math.random() * (backoff / 2);
  return Math.min(RETRY_MAX_DELAY_MS, Math.max(jittered, retryAfterMs ?? 0));
};

class RuleSearchSync {
  private readonly result: SyncRuleSearchResult = {
    rulesCompared: 0,
    documentsWritten: 0,
    documentsTouched: 0,
    documentsDeleted: 0,
    completed: false,
  };
  private readonly ruleIds = new Set<string>();
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly params: SyncRuleSearchParams) {
    this.sleep = params.sleep ?? defaultSleep;
  }

  private get isAborted(): boolean {
    return this.params.abortSignal?.aborted === true;
  }

  public async run(): Promise<SyncRuleSearchResult> {
    const { esClient, spaceId, rebuild, logger } = this.params;
    await ensureRuleSearchIndex(esClient);
    if (rebuild) {
      await deleteRuleSearchSpace(esClient, spaceId);
      await writeRuleSearchMarker(esClient, {
        type: 'marker',
        space_id: spaceId,
        first_sync_complete: false,
      });
    }

    let searchAfter: SortResults | undefined;
    do {
      if (this.isAborted) {
        logger.warn(
          `AI search sync of space [${spaceId}] stopped after ${this.ruleIds.size} rules: the run timed out. The next run continues.`
        );
        return this.result;
      }
      const page = await this.readPage(searchAfter);
      await this.syncRules(page.rules);
      searchAfter = page.next;
    } while (searchAfter);

    this.result.rulesCompared = this.ruleIds.size;
    this.result.documentsDeleted = await deleteRuleSearchDocumentsNotIn(esClient, spaceId, [
      ...this.ruleIds,
    ]);
    await writeRuleSearchMarker(esClient, {
      type: 'marker',
      space_id: spaceId,
      first_sync_complete: true,
      last_sync_at: new Date().toISOString(),
    });
    this.result.completed = true;
    return this.result;
  }

  /**
   * The next page of rule ids and update times, oldest update first. The rules client has no
   * point in time, so the order has no tiebreaker: when a full page ends at the time `t`, the page
   * also reads every rule updated at `t`, and the next page starts after `t`. A rule that changes
   * during the run gets a later time, so a later page reads it again.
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
      await this.syncBatch(batch);
      for (const { id } of batch) {
        this.ruleIds.add(id);
      }
    }
  }

  /** One `mget`, then a load of the rules with a new update time, then one `_bulk`. */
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
    await this.writeWithRetries(entries);
  }

  /**
   * Writes the entries with `_bulk`. Elasticsearch embeds each new text with a call to the
   * Elastic Inference Service. When it answers 429, the entries that failed are written again
   * after a backoff, at most 3 times, then the run fails. The next run continues: the text hash
   * skips the rules that are already embedded.
   */
  private async writeWithRetries(entries: BulkEntry[]): Promise<void> {
    const { esClient } = this.params;
    let pending = entries;
    for (let attempt = 0; pending.length > 0; attempt++) {
      const batch = pending;
      let rateLimited: BulkEntry[] = [];
      let retryAfterMs: number | undefined;
      try {
        const response = await esClient.bulk({
          index: RULE_SEARCH_INDEX,
          operations: batch.flatMap((entry): Array<BulkOperationContainer | object> =>
            entry.action === 'index'
              ? [{ index: { _id: entry.id } }, entry.document]
              : [
                  { update: { _id: entry.id } },
                  { doc: { source_updated_at: entry.sourceUpdatedAt } },
                ]
          ),
        });
        const failures: string[] = [];
        response.items.forEach((item, index) => {
          const outcome = item.index ?? item.update;
          if (!outcome?.error) {
            if (batch[index].action === 'index') {
              this.result.documentsWritten += 1;
            } else {
              this.result.documentsTouched += 1;
            }
          } else if (outcome.status === 429) {
            rateLimited.push(batch[index]);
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
      } catch (error) {
        if (getStatusCode(error) !== 429) {
          throw error;
        }
        rateLimited = batch;
        retryAfterMs = parseRetryAfterMs(error);
      }

      if (rateLimited.length > 0) {
        if (attempt >= RATE_LIMIT_RETRIES) {
          throw new Error(
            `The Elastic Inference Service rate limit (429) stopped the write of ${rateLimited.length} rules after ${RATE_LIMIT_RETRIES} retries. The next run continues.`
          );
        }
        const delayMs = getRetryDelayMs(attempt, retryAfterMs);
        this.params.logger.warn(
          `AI search sync of space [${this.params.spaceId}]: ${rateLimited.length} rules got a 429 error. Retry ${attempt + 1} of ${RATE_LIMIT_RETRIES} in ${Math.round(delayMs)} ms.`
        );
        await this.sleep(delayMs);
      }
      pending = rateLimited;
    }
  }
}

/**
 * One full sync of a space, page by page:
 * 1. The rules client gives the next page of 200 rules (id and `updatedAt`).
 * 2. One `mget` reads their documents. A rule with a new update time is loaded and its text is
 *    built. A new text is written with `_bulk` and embedded. The same text updates the time only.
 * 3. After the last page, one `delete_by_query` deletes the documents of rules not in the list.
 * 4. The marker of the space gets `first_sync_complete: true` and the time of this sync.
 */
export const syncRuleSearch = (params: SyncRuleSearchParams): Promise<SyncRuleSearchResult> =>
  new RuleSearchSync(params).run();
