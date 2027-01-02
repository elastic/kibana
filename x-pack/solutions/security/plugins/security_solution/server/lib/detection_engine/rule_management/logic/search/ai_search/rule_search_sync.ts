/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, sum, uniqBy } from 'lodash';
import pMap from 'p-map';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { FindResult, RulesClient } from '@kbn/alerting-plugin/server';
import type { RuleAlertType, RuleParams } from '../../../../rule_schema';
import { convertRuleIdsToKQL } from '../enrich_filter_with_rule_ids';
import { enrichFilterWithRuleTypeMapping } from '../enrich_filter_with_rule_type_mappings';
import { RULE_SEARCH_FORMAT_VERSION, buildRuleSearchDocument } from './rule_search_document';
import { RULE_SEARCH_INDEX, ruleSearchDocumentId } from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

export const SYNC_CHUNK_SIZE = 200;
const MAX_SAME_TIME_RULES = 10_000;
const TEXTS_PER_MODEL_CALL = 16;
/** More calls at once slowed the UI node in the size tests. */
const MAX_MODEL_CALLS = 2;

export interface WalkPosition {
  updatedAt: string;
  exclusive?: boolean;
}

export interface FailedRule {
  id: string;
  error: string;
}

interface WalkChunk {
  rules: RuleAlertType[];
  failed: FailedRule[];
  next?: WalkPosition;
}

type SyncCounts = ReturnType<typeof emptySyncCounts>;

export const emptySyncCounts = () => ({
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

const toFailedRules = (errors: FindResult<RuleParams>['errors'] = []): FailedRule[] =>
  errors.map(({ message, rule }) => ({ id: rule.id, error: message }));

export const createRulesReader =
  (rulesClient: RulesClient, fields?: string[]) =>
  async (filter: string | undefined, perPage: number) => {
    const { data, errors, total, searchAfter } = await rulesClient.find<RuleParams>({
      options: {
        filter: enrichFilterWithRuleTypeMapping(filter),
        fields,
        sortField: 'updatedAt',
        sortOrder: 'asc',
        page: 1,
        perPage,
      },
      allowPartialResults: true,
    });
    return {
      rules: data,
      failed: toFailedRules(errors),
      total,
      // The last rule can fail to transform, but it still has a sort value.
      lastUpdatedAt: searchAfter ? new Date(searchAfter[0] as number).toISOString() : undefined,
    };
  };

type ReadRules = ReturnType<typeof createRulesReader>;

export const readRulesByIds = async (
  rulesClient: RulesClient,
  ids: string[]
): Promise<{ rules: RuleAlertType[]; failed: FailedRule[] }> => {
  const { data, errors } = await rulesClient.find<RuleParams>({
    options: {
      filter: enrichFilterWithRuleTypeMapping(convertRuleIdsToKQL(ids)),
      page: 1,
      perPage: ids.length,
    },
    allowPartialResults: true,
  });
  return { rules: data, failed: toFailedRules(errors) };
};

/** The sort has no tiebreaker, so the next page must include the last timestamp. */
export async function* walkRules(
  readRules: ReadRules,
  start?: WalkPosition,
  chunkSize = SYNC_CHUNK_SIZE
): AsyncGenerator<WalkChunk> {
  let from = start;
  while (true) {
    const filter =
      from && `alert.attributes.updatedAt ${from.exclusive ? '>' : '>='} "${from.updatedAt}"`;
    const { rules, failed, lastUpdatedAt } = await readRules(filter, chunkSize);
    if (rules.length + failed.length < chunkSize || !lastUpdatedAt) {
      yield { rules, failed };
      return;
    }
    const firstUpdatedAt = rules[0]?.updatedAt.toISOString() ?? lastUpdatedAt;
    if (firstUpdatedAt !== lastUpdatedAt) {
      from = { updatedAt: lastUpdatedAt };
      yield { rules, failed, next: from };
    } else {
      // An inclusive read would repeat this page, so read the whole group before moving past it.
      const group = await readRules(
        `alert.attributes.updatedAt >= "${lastUpdatedAt}" and alert.attributes.updatedAt <= "${lastUpdatedAt}"`,
        MAX_SAME_TIME_RULES
      );
      if (group.total > MAX_SAME_TIME_RULES) {
        throw new Error(
          `${group.total} rules have the same update time ${lastUpdatedAt}. The sync can read at most ${MAX_SAME_TIME_RULES}.`
        );
      }
      from = { updatedAt: lastUpdatedAt, exclusive: true };
      yield {
        rules: uniqBy([...rules, ...group.rules], 'id'),
        failed: uniqBy([...failed, ...group.failed], 'id'),
        next: from,
      };
    }
  }
}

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
  if (rules.length === 0) {
    return { counts: emptySyncCounts(), failed: [] };
  }
  const { docs } = await esClient.mget<
    Pick<RuleSearchRuleDocument, 'text_hash' | 'source_updated_at' | 'format_version'>
  >(
    {
      index: RULE_SEARCH_INDEX,
      ids: rules.map(({ id }) => ruleSearchDocumentId(spaceId, id)),
      _source: ['text_hash', 'source_updated_at', 'format_version'],
    },
    { signal }
  );
  let skipped = 0;
  const changed: RuleSearchRuleDocument[] = [];
  const timeOnly: RuleSearchRuleDocument[] = [];
  // Elasticsearch returns one result per ID in request order, including errors.
  for (const [index, doc] of docs.entries()) {
    if ('error' in doc) {
      throw new Error(
        `Could not read rule search document ${doc._id}: ${doc.error.reason ?? doc.error.type}`
      );
    }
    const rule = rules[index];
    const old = doc._source;
    const updatedAt = rule.updatedAt.toISOString();
    if (old?.source_updated_at === updatedAt && old.format_version === RULE_SEARCH_FORMAT_VERSION) {
      skipped++;
    } else {
      const document = buildRuleSearchDocument(spaceId, rule);
      (old?.text_hash === document.text_hash ? timeOnly : changed).push(document);
    }
  }

  const failed: FailedRule[] = [];
  const write = async (action: 'index' | 'update', documents: RuleSearchRuleDocument[]) => {
    const operations = documents.flatMap((doc) => [
      { [action]: { _id: ruleSearchDocumentId(spaceId, doc.rule_uuid) } },
      action === 'index'
        ? doc
        : { doc: { source_updated_at: doc.source_updated_at, format_version: doc.format_version } },
    ]);
    const { items } = await esClient.bulk({ index: RULE_SEARCH_INDEX, operations }, { signal });
    let written = documents.length;
    for (const [index, item] of items.entries()) {
      const result = item[action];
      if (result?.error) {
        const { status, error } = result;
        const reason = error.reason ?? error.type;
        const id = documents[index].rule_uuid;
        if (
          status === 429 ||
          status >= 500 ||
          [error.type, error.caused_by?.type].some((type) => type?.includes('inference'))
        ) {
          throw new Error(`The write of rule [${id}] failed with status ${status}: ${reason}`);
        }
        failed.push({ id, error: reason });
        written--;
      }
    }
    return written;
  };

  const timeUpdated = timeOnly.length > 0 ? await write('update', timeOnly) : 0;
  const writes = await pMap(
    chunk(changed, TEXTS_PER_MODEL_CALL),
    (group) => write('index', group),
    { concurrency: MAX_MODEL_CALLS }
  );
  return {
    counts: {
      read: rules.length,
      skipped,
      timeUpdated,
      written: sum(writes),
      modelCalls: writes.length,
    },
    failed,
  };
};

export interface SyncWalkResult {
  position?: WalkPosition;
  counts: SyncCounts;
  failed: FailedRule[];
  error?: Error;
}

/** Check the deadline between chunks so a resumed walk starts at a complete chunk boundary. */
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
      position = walkChunk.next;
      if (!position || signal.aborted || Date.now() >= deadline) {
        break;
      }
    }
  } catch (error) {
    return { position, counts, failed, error };
  }
  return { position, counts, failed };
};
