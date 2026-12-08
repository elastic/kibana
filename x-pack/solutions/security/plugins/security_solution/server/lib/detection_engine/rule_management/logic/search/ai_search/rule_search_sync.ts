/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutPromise } from 'timers/promises';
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
  readRuleSearchMarkerVersion,
  ruleSearchDocumentId,
  writeRuleSearchMarker,
} from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

/** Rules read, compared and written in one page. */
const SYNC_PAGE_SIZE = 200;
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
  /** Set when the run times out or is cancelled. */
  abortSignal?: AbortSignal;
  /** When the run times out. A retry that would wait past it stops the run instead. */
  deadline?: Date;
  logger: Logger;
  /** Waits before a retry, and ends early when the signal aborts. Tests replace it. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface SyncRuleSearchResult {
  rulesCompared: number;
  documentsWritten: number;
  documentsTimeUpdated: number;
  documentsDeleted: number;
  /** False when the run stopped before the end: no delete and no marker write happened. */
  completed: boolean;
}

/** The cause of an error that stops the run. The documents written so far stay, and the next run continues. */
const SYNC_STOPPED = Symbol('syncStopped');

type DocumentVersion = Pick<RuleSearchRuleDocument, 'text_hash' | 'source_updated_at'>;

interface RuleVersion {
  id: string;
  updatedAt: string;
}

type BulkEntry =
  | { action: 'index'; id: string; document: RuleSearchRuleDocument }
  | { action: 'update'; id: string; sourceUpdatedAt: string };

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  setTimeoutPromise(ms, undefined, { signal }).catch(() => {});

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

/** Exponential backoff with full jitter, capped at 60 seconds, and never shorter than `Retry-After`. */
const getRetryDelayMs = (attempt: number, retryAfterMs: number | undefined): number => {
  const backoff = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** attempt);
  const jittered = backoff / 2 + Math.random() * (backoff / 2);
  return Math.max(jittered, retryAfterMs ?? 0);
};

class RuleSearchSync {
  private readonly result: SyncRuleSearchResult = {
    rulesCompared: 0,
    documentsWritten: 0,
    documentsTimeUpdated: 0,
    documentsDeleted: 0,
    completed: false,
  };
  private readonly ruleIds = new Set<string>();
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(private readonly params: SyncRuleSearchParams) {
    this.sleep = params.sleep ?? defaultSleep;
  }

  private throwIfAborted(): void {
    if (this.params.abortSignal?.aborted) {
      throw new Error('the run timed out or was cancelled', { cause: SYNC_STOPPED });
    }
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
    // A Rebuild that is requested while this run works changes the marker. Then this run must not
    // mark the sync complete.
    const markerVersion = await readRuleSearchMarkerVersion(esClient, spaceId);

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
    const markerWritten = await writeRuleSearchMarker(
      esClient,
      {
        type: 'marker',
        space_id: spaceId,
        first_sync_complete: true,
        last_sync_at: new Date().toISOString(),
      },
      markerVersion
    );
    if (!markerWritten) {
      logger.info(
        `AI search sync of space [${spaceId}] did not update the marker: a Rebuild was requested during the run.`
      );
    }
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
      this.throwIfAborted();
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
   * after a backoff, at most 3 times, then the run fails. A wait that ends after the run times out
   * stops the run instead. The next run continues: the text hash skips the rules that are already
   * embedded.
   */
  private async writeWithRetries(entries: BulkEntry[]): Promise<void> {
    let pending = entries;
    for (let attempt = 0; pending.length > 0; attempt++) {
      const { rateLimited, retryAfterMs } = await this.write(pending);
      if (rateLimited.length > 0) {
        if (attempt >= RATE_LIMIT_RETRIES) {
          throw new Error(
            `The Elastic Inference Service rate limit (429) stopped the write of ${rateLimited.length} rules after ${RATE_LIMIT_RETRIES} retries. The next run continues.`
          );
        }
        await this.waitBeforeRetry(attempt, retryAfterMs, rateLimited.length);
      }
      pending = rateLimited;
    }
  }

  /** One `_bulk`. Returns the entries that got a 429 error. Any other error fails the run. */
  private async write(
    batch: BulkEntry[]
  ): Promise<{ rateLimited: BulkEntry[]; retryAfterMs?: number }> {
    let response;
    try {
      response = await this.params.esClient.bulk({
        index: RULE_SEARCH_INDEX,
        operations: batch.flatMap((entry): Array<BulkOperationContainer | object> =>
          entry.action === 'index'
            ? [{ index: { _id: entry.id } }, entry.document]
            : [{ update: { _id: entry.id } }, { doc: { source_updated_at: entry.sourceUpdatedAt } }]
        ),
      });
    } catch (error) {
      if (getStatusCode(error) !== 429) {
        throw error;
      }
      return { rateLimited: batch, retryAfterMs: parseRetryAfterMs(error) };
    }

    const rateLimited: BulkEntry[] = [];
    const failures: string[] = [];
    response.items.forEach((item, index) => {
      const outcome = item.index ?? item.update;
      if (!outcome?.error) {
        if (batch[index].action === 'index') {
          this.result.documentsWritten += 1;
        } else {
          this.result.documentsTimeUpdated += 1;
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
    return { rateLimited };
  }

  private async waitBeforeRetry(
    attempt: number,
    retryAfterMs: number | undefined,
    rateLimitedCount: number
  ): Promise<void> {
    const { abortSignal, deadline, logger, spaceId } = this.params;
    const delayMs = getRetryDelayMs(attempt, retryAfterMs);
    const seconds = Math.ceil(delayMs / 1000);
    if (deadline && Date.now() + delayMs >= deadline.getTime()) {
      throw new Error(
        `the rate limit (429) asks to wait ${seconds} s, which ends after the run times out`,
        { cause: SYNC_STOPPED }
      );
    }
    logger.warn(
      `AI search sync of space [${spaceId}]: ${rateLimitedCount} rules got a 429 error. Retry ${
        attempt + 1
      } of ${RATE_LIMIT_RETRIES} in ${seconds} s.`
    );
    await this.sleep(delayMs, abortSignal);
    this.throwIfAborted();
  }
}

/**
 * One full sync of a space, page by page:
 * 1. The rules client gives the next page of 200 rules (id and `updatedAt`).
 * 2. One `mget` reads their documents. A rule with a new update time is loaded and its text is
 *    built. A new text is written with `_bulk` and embedded. The same text updates the time only.
 * 3. After the last page, one `delete_by_query` deletes the documents of rules not in the list.
 * 4. The marker of the space gets `first_sync_complete: true` and the time of this sync.
 * A run that times out or is cancelled stops before the next batch, and skips steps 3 and 4.
 */
export const syncRuleSearch = (params: SyncRuleSearchParams): Promise<SyncRuleSearchResult> =>
  new RuleSearchSync(params).run();
