/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, uniqBy } from 'lodash';
import pMap from 'p-map';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type {
  BulkOperationContainer,
  BulkResponse,
  ErrorCause,
} from '@elastic/elasticsearch/lib/api/types';
import type { RuleAlertType, RuleParams } from '../../../../rule_schema';
import { enrichFilterWithRuleIds } from '../enrich_filter_with_rule_ids';
import { enrichFilterWithRuleTypeMapping } from '../enrich_filter_with_rule_type_mappings';
import { RULE_SEARCH_FORMAT_VERSION, buildRuleSearchDocument } from './rule_search_document';
import { RULE_SEARCH_INDEX, ruleSearchDocumentId } from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

export const SYNC_CHUNK_SIZE = 200;
/** The most rules with one `updatedAt` that one read can take. The largest group seen was 50. */
const MAX_SAME_TIME_RULES = 10_000;
const TEXTS_PER_MODEL_CALL = 16;
/** More calls at once slowed the UI node in the size tests. */
const MAX_MODEL_CALLS = 2;

/** The walk reads the rules with `updatedAt >= updatedAt`, or `>` when `exclusive` is set. */
export interface WalkPosition {
  updatedAt: string;
  exclusive?: boolean;
}

export interface FailedRule {
  id: string;
  error: string;
}

export interface RulesPage {
  rules: RuleAlertType[];
  failed: FailedRule[];
  total: number;
  /** The `updatedAt` of the last rule of the page, also when the rules client could not read it. */
  lastUpdatedAt?: string;
}

export type ReadRules = (
  query: { from?: WalkPosition; at?: string },
  perPage: number
) => Promise<RulesPage>;

export interface WalkChunk {
  rules: RuleAlertType[];
  failed: FailedRule[];
  next?: WalkPosition;
}

export interface SyncCounts {
  read: number;
  skipped: number;
  timeUpdated: number;
  written: number;
  modelCalls: number;
}

export const emptySyncCounts = (): SyncCounts => ({
  read: 0,
  skipped: 0,
  timeUpdated: 0,
  written: 0,
  modelCalls: 0,
});

export const addSyncCounts = (total: SyncCounts, part: SyncCounts): SyncCounts => ({
  read: total.read + part.read,
  skipped: total.skipped + part.skipped,
  timeUpdated: total.timeUpdated + part.timeUpdated,
  written: total.written + part.written,
  modelCalls: total.modelCalls + part.modelCalls,
});

const timeFilter = ({ from, at }: { from?: WalkPosition; at?: string }): string | undefined => {
  if (at) {
    return `alert.attributes.updatedAt >= "${at}" and alert.attributes.updatedAt <= "${at}"`;
  }
  if (from) {
    return `alert.attributes.updatedAt ${from.exclusive ? '>' : '>='} "${from.updatedAt}"`;
  }
  return undefined;
};

const toFailedRules = (errors: Array<{ message: string; rule: { id: string } }> = []) =>
  errors.map(({ message, rule }) => ({ id: rule.id, error: message }));

export const createRulesReader =
  (rulesClient: RulesClient, fields?: string[]): ReadRules =>
  async (query, perPage) => {
    const { data, errors, total, searchAfter } = await rulesClient.find<RuleParams>({
      options: {
        filter: enrichFilterWithRuleTypeMapping(timeFilter(query)),
        fields,
        sortField: 'updatedAt',
        sortOrder: 'asc',
        page: 1,
        perPage,
      },
      // A rule that the rules client cannot read goes to the failed list and does not stop the walk.
      allowPartialResults: true,
    });
    return {
      rules: data,
      failed: toFailedRules(errors),
      total,
      lastUpdatedAt: searchAfter ? new Date(searchAfter[0] as number).toISOString() : undefined,
    };
  };

export const readRulesByIds = async (
  rulesClient: RulesClient,
  ids: string[]
): Promise<{ rules: RuleAlertType[]; failed: FailedRule[] }> => {
  const { data, errors } = await rulesClient.find<RuleParams>({
    options: {
      filter: enrichFilterWithRuleTypeMapping(enrichFilterWithRuleIds(undefined, ids)),
      page: 1,
      perPage: ids.length,
    },
    allowPartialResults: true,
  });
  return { rules: data, failed: toFailedRules(errors) };
};

/**
 * Reads all rules from `start` in chunks, ordered by `updatedAt`. The rules client has no point in
 * time and no tiebreaker for the sort, so each chunk starts at the time of the last rule of the
 * previous chunk, and the skip makes the rules read again cheap. A full chunk with one time reads
 * all rules of that time at once, and the next chunk starts after that time.
 */
export async function* walkRules(
  readRules: ReadRules,
  start?: WalkPosition,
  chunkSize = SYNC_CHUNK_SIZE
): AsyncGenerator<WalkChunk> {
  let from = start;
  while (true) {
    const page = await readRules({ from }, chunkSize);
    const { lastUpdatedAt } = page;
    if (page.rules.length + page.failed.length < chunkSize || !lastUpdatedAt) {
      yield { rules: page.rules, failed: page.failed };
      return;
    }
    const firstUpdatedAt = page.rules[0]?.updatedAt ?? lastUpdatedAt;
    if (new Date(firstUpdatedAt).toISOString() !== lastUpdatedAt) {
      from = { updatedAt: lastUpdatedAt };
      yield { rules: page.rules, failed: page.failed, next: from };
    } else {
      const group = await readRules({ at: lastUpdatedAt }, MAX_SAME_TIME_RULES);
      if (group.total > MAX_SAME_TIME_RULES) {
        throw new Error(
          `${group.total} rules have the same update time ${lastUpdatedAt}. The sync can read at most ${MAX_SAME_TIME_RULES}.`
        );
      }
      from = { updatedAt: lastUpdatedAt, exclusive: true };
      yield {
        rules: uniqBy([...page.rules, ...group.rules], 'id'),
        failed: uniqBy([...page.failed, ...group.failed], 'id'),
        next: from,
      };
    }
  }
}

type DocumentVersion = Pick<
  RuleSearchRuleDocument,
  'text_hash' | 'source_updated_at' | 'format_version'
>;

const isServiceError = (status: number, error: ErrorCause): boolean =>
  status === 429 ||
  status >= 500 ||
  [error.type, error.caused_by?.type].some((type) => type?.includes('inference'));

/**
 * Returns the rules whose write failed for a reason of that rule. Throws on a model or service
 * error, so the walk stops before this chunk and the task backs off.
 */
const failuresOf = (response: BulkResponse, ids: string[]): FailedRule[] =>
  response.items.flatMap((item, index) => {
    const result = item.index ?? item.update;
    if (!result?.error) {
      return [];
    }
    const { status, error } = result;
    const reason = error.reason ?? error.type;
    if (isServiceError(status, error)) {
      throw new Error(`The write of rule [${ids[index]}] failed with status ${status}: ${reason}`);
    }
    return [{ id: ids[index], error: reason }];
  });

export const syncRuleChunk = async ({
  esClient,
  spaceId,
  rules,
  signal,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  rules: RuleAlertType[];
  signal: AbortSignal;
}): Promise<{ counts: SyncCounts; failed: FailedRule[] }> => {
  const counts = { ...emptySyncCounts(), read: rules.length };
  if (rules.length === 0) {
    return { counts, failed: [] };
  }
  const { docs } = await esClient.mget<DocumentVersion>(
    {
      index: RULE_SEARCH_INDEX,
      ids: rules.map(({ id }) => ruleSearchDocumentId(spaceId, id)),
      _source: ['text_hash', 'source_updated_at', 'format_version'],
    },
    { signal }
  );
  const existing = new Map(
    docs.flatMap((doc) =>
      'found' in doc && doc.found && doc._source ? [[doc._id, doc._source]] : []
    )
  );

  const changed: RuleSearchRuleDocument[] = [];
  const timeOnly: RuleSearchRuleDocument[] = [];
  for (const rule of rules) {
    const old = existing.get(ruleSearchDocumentId(spaceId, rule.id));
    const updatedAt = new Date(rule.updatedAt).toISOString();
    if (old?.source_updated_at === updatedAt && old.format_version === RULE_SEARCH_FORMAT_VERSION) {
      counts.skipped += 1;
    } else {
      const document = buildRuleSearchDocument(spaceId, rule);
      (old?.text_hash === document.text_hash ? timeOnly : changed).push(document);
    }
  }

  const failed: FailedRule[] = [];
  if (timeOnly.length > 0) {
    const response = await esClient.bulk(
      {
        index: RULE_SEARCH_INDEX,
        operations: timeOnly.flatMap((doc): Array<BulkOperationContainer | object> => [
          { update: { _id: ruleSearchDocumentId(spaceId, doc.rule_uuid) } },
          { doc: { source_updated_at: doc.source_updated_at, format_version: doc.format_version } },
        ]),
      },
      { signal }
    );
    const timeFailures = failuresOf(
      response,
      timeOnly.map(({ rule_uuid: id }) => id)
    );
    counts.timeUpdated += timeOnly.length - timeFailures.length;
    failed.push(...timeFailures);
  }

  await pMap(
    chunk(changed, TEXTS_PER_MODEL_CALL),
    async (group) => {
      counts.modelCalls += 1;
      const response = await esClient.bulk(
        {
          index: RULE_SEARCH_INDEX,
          operations: group.flatMap((doc) => [
            { index: { _id: ruleSearchDocumentId(spaceId, doc.rule_uuid) } },
            doc,
          ]),
        },
        { signal }
      );
      const writeFailures = failuresOf(
        response,
        group.map(({ rule_uuid: id }) => id)
      );
      counts.written += group.length - writeFailures.length;
      failed.push(...writeFailures);
    },
    { concurrency: MAX_MODEL_CALLS }
  );
  return { counts, failed };
};

export interface SyncWalkResult {
  position?: WalkPosition;
  counts: SyncCounts;
  failed: FailedRule[];
  error?: Error;
}

/**
 * Checks the deadline between chunks, so a run can last the budget plus one chunk. An error stops
 * the walk at the last good chunk.
 */
export const syncRuleSearchWalk = async ({
  esClient,
  spaceId,
  readRules,
  start,
  deadline,
  signal,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  readRules: ReadRules;
  start?: WalkPosition;
  deadline: number;
  signal: AbortSignal;
}): Promise<SyncWalkResult> => {
  let counts = emptySyncCounts();
  const failed: FailedRule[] = [];
  let position = start;
  try {
    for await (const walkChunk of walkRules(readRules, start)) {
      const result = await syncRuleChunk({ esClient, spaceId, rules: walkChunk.rules, signal });
      counts = addSyncCounts(counts, result.counts);
      failed.push(...walkChunk.failed, ...result.failed);
      if (!walkChunk.next) {
        return { counts, failed };
      }
      position = walkChunk.next;
      if (signal.aborted || Date.now() >= deadline) {
        break;
      }
    }
  } catch (error) {
    return { position, counts, failed, error };
  }
  return { position, counts, failed };
};
