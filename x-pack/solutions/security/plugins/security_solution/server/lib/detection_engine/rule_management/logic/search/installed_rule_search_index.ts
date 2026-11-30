/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import {
  isSavedObjectErrorResult,
  type CoreStart,
  type ElasticsearchClient,
  type ISavedObjectsRepository,
} from '@kbn/core/server';
import type { BulkOperationContainer } from '@elastic/elasticsearch/lib/api/types';
import { SECURITY_SOLUTION_RULE_TYPE_IDS, SIGNALS_ID } from '@kbn/securitysolution-rules';
import type { RuleParams } from '../../../rule_schema';

const INDEX = '.kibana-security-installed-rule-search-v1';
const INFERENCE_IDS = ['.jina-embeddings-v5-text-small', '.multilingual-e5-small-elasticsearch'];
const PAGE_SIZE = 100;
const RULE_TYPE = 'alert';
const RULE_TYPES = [...SECURITY_SOLUTION_RULE_TYPE_IDS, SIGNALS_ID];
const RULE_TYPE_FILTER = `alert.attributes.alertTypeId: (${RULE_TYPES.join(' OR ')})`;

interface RuleAttributes {
  alertTypeId: string;
  name: string;
  tags: string[];
  params: RuleParams;
}

interface SearchDocument {
  space_id: string;
  rule_id: string;
  content: string;
  content_hash: string;
  source_version?: string;
}

interface SyncStats {
  checked: number;
  indexed: number;
  deleted: number;
}

export const makeRuleSearchRepository = (core: CoreStart): ISavedObjectsRepository =>
  core.savedObjects.createInternalRepository([RULE_TYPE]);

const getDocumentId = (spaceId: string, ruleId: string) => `rule:${spaceId}:${ruleId}`;
const getStatusId = (spaceId: string) => `status:${spaceId}`;

const isElasticsearchError = (error: unknown, statusCode: number, type?: string): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'meta' in error &&
  (error.meta as { statusCode?: number; body?: { error?: { type?: string } } }).statusCode ===
    statusCode &&
  (type === undefined ||
    (error.meta as { body?: { error?: { type?: string } } }).body?.error?.type === type);

const findInferenceEndpoint = async (client: ElasticsearchClient): Promise<string | undefined> => {
  for (const inferenceId of INFERENCE_IDS) {
    try {
      await client.inference.get({ inference_id: inferenceId });
      return inferenceId;
    } catch (error) {
      if (!isElasticsearchError(error, 404)) throw error;
    }
  }
};

export const hasRuleSearchModel = async (client: ElasticsearchClient): Promise<boolean> =>
  Boolean(await findInferenceEndpoint(client));

export const getRuleSearchIndexStatus = async (
  client: ElasticsearchClient,
  spaceId: string
): Promise<'ready' | 'indexing' | 'error'> => {
  try {
    const result = await client.get<{ status: 'indexing' | 'ready' | 'error' }>({
      index: INDEX,
      id: getStatusId(spaceId),
    });
    return result._source?.status ?? 'indexing';
  } catch (error) {
    if (isElasticsearchError(error, 404)) return 'indexing';
    throw error;
  }
};

export const resetRuleSearchIndexStatus = async (
  client: ElasticsearchClient,
  spaceId: string
): Promise<void> => {
  if (await client.indices.exists({ index: INDEX })) {
    await client.index({
      index: INDEX,
      id: getStatusId(spaceId),
      document: { status: 'indexing' },
    });
  }
};

const ensureIndex = async (client: ElasticsearchClient): Promise<void> => {
  if (await client.indices.exists({ index: INDEX })) return;
  const inferenceId = await findInferenceEndpoint(client);
  if (!inferenceId) throw new Error('No supported embedding endpoint is available');
  try {
    await client.indices.create({
      index: INDEX,
      mappings: {
        dynamic: 'strict',
        properties: {
          space_id: { type: 'keyword' },
          rule_id: { type: 'keyword' },
          content: { type: 'semantic_text', inference_id: inferenceId },
          content_hash: { type: 'keyword' },
          source_version: { type: 'keyword' },
          status: { type: 'keyword' },
        },
      },
    });
  } catch (error) {
    if (!isElasticsearchError(error, 400, 'resource_already_exists_exception')) throw error;
  }
};

const toSearchDocument = (
  spaceId: string,
  id: string,
  rule: RuleAttributes,
  version?: string
): SearchDocument => {
  const { description, threat, relatedIntegrations } = rule.params;
  const mitre = (threat ?? []).flatMap(({ tactic, technique }) => [
    tactic.id,
    tactic.name,
    ...(technique ?? []).flatMap(({ id: techniqueId, name }) => [techniqueId, name]),
  ]);
  const content = [
    rule.name,
    description,
    rule.tags.join(', '),
    mitre.join(', '),
    (relatedIntegrations ?? []).map(({ package: name }) => name).join(', '),
  ]
    .filter(Boolean)
    .join('\n');
  return {
    space_id: spaceId,
    rule_id: id,
    content,
    content_hash: createHash('sha256').update(content).digest('hex'),
    ...(version ? { source_version: version } : {}),
  };
};

const readRulesById = async (
  rules: ISavedObjectsRepository,
  spaceId: string,
  ids: string[],
  deleteOnly: boolean
) => {
  const { saved_objects: objects } = await rules.bulkGet<RuleAttributes>(
    ids.map((id) => ({
      id,
      type: RULE_TYPE,
      fields: deleteOnly
        ? ['alertTypeId']
        : [
            'alertTypeId',
            'name',
            'tags',
            'params.description',
            'params.threat',
            'params.relatedIntegrations',
          ],
    })),
    { namespace: spaceId === 'default' ? undefined : spaceId }
  );
  return objects.map((object) => {
    if (!isSavedObjectErrorResult(object)) {
      return {
        id: object.id,
        version: object.version,
        rule: RULE_TYPES.some((type) => type === object.attributes.alertTypeId)
          ? object.attributes
          : undefined,
      };
    }
    if (object.error.statusCode !== 404) {
      throw new Error(`Couldn't read rule ${object.id}: ${object.error.message}`);
    }
    return { id: object.id, version: undefined, rule: undefined };
  });
};

const syncBatch = async (
  client: ElasticsearchClient,
  rules: ISavedObjectsRepository,
  spaceId: string,
  ids: string[],
  stats: SyncStats,
  deleteOnly = false,
  refresh = false,
  snapshotVersions?: ReadonlyMap<string, string | undefined>
): Promise<void> => {
  if (ids.length === 0) return;
  const documents = await client.mget<Pick<SearchDocument, 'content_hash' | 'source_version'>>({
    index: INDEX,
    ids: ids.map((id) => getDocumentId(spaceId, id)),
    _source: ['content_hash', 'source_version'],
  });
  const existing = new Map(
    documents.docs.flatMap((doc) =>
      'found' in doc && doc.found ? [[doc._id, doc._source] as const] : []
    )
  );
  if (documents.docs.some((doc) => 'error' in doc)) {
    throw new Error('Could not read existing rule search documents');
  }
  const changedIds = snapshotVersions
    ? ids.filter((id) => {
        const version = snapshotVersions.get(id);
        return !version || existing.get(getDocumentId(spaceId, id))?.source_version !== version;
      })
    : ids;
  stats.checked += ids.length;
  if (changedIds.length === 0) return;
  const current = await readRulesById(rules, spaceId, changedIds, deleteOnly);
  const operations: Array<
    BulkOperationContainer | SearchDocument | { doc: { source_version: string } }
  > = [];
  for (const { id, rule, version } of current) {
    const documentId = getDocumentId(spaceId, id);
    if (!rule) {
      if (existing.has(documentId)) operations.push({ delete: { _id: documentId } });
      continue;
    }
    if (deleteOnly) continue;
    const document = toSearchDocument(spaceId, id, rule, version);
    const previous = existing.get(documentId);
    if (previous?.content_hash !== document.content_hash) {
      operations.push({ index: { _id: documentId } }, document);
    } else if (version && previous.source_version !== version) {
      operations.push({ update: { _id: documentId } }, { doc: { source_version: version } });
    }
  }
  if (operations.length === 0) return;
  const result = await client.bulk({
    index: INDEX,
    operations,
    refresh: refresh ? 'wait_for' : false,
  });
  const failures: string[] = [];
  for (const item of result.items) {
    const action = item.index ?? item.delete ?? item.update;
    if (!action) continue;
    if (action.error) failures.push(`${action._id}: ${action.error.type}`);
    else if (item.index) stats.indexed += 1;
    else if (item.delete) stats.deleted += 1;
  }
  if (failures.length > 0) {
    throw new Error(`Failed to sync installed rule search documents: ${failures.join(', ')}`);
  }
};

const reconcile = async (
  client: ElasticsearchClient,
  rules: ISavedObjectsRepository,
  spaceId: string,
  stats: SyncStats
): Promise<void> => {
  const finder = rules.createPointInTimeFinder({
    type: RULE_TYPE,
    namespaces: [spaceId],
    filter: RULE_TYPE_FILTER,
    fields: [],
    perPage: PAGE_SIZE,
  });
  try {
    for await (const page of finder.find()) {
      await syncBatch(
        client,
        rules,
        spaceId,
        page.saved_objects.map(({ id }) => id),
        stats,
        false,
        false,
        new Map(page.saved_objects.map(({ id, version }) => [id, version]))
      );
    }
  } finally {
    await finder.close();
  }

  let after: string | undefined;
  do {
    const page = await client.search<Pick<SearchDocument, 'rule_id'>>({
      index: INDEX,
      size: PAGE_SIZE,
      sort: [{ rule_id: 'asc' }],
      _source: ['rule_id'],
      query: {
        bool: { filter: [{ term: { space_id: spaceId } }, { exists: { field: 'rule_id' } }] },
      },
      ...(after ? { search_after: [after] } : {}),
    });
    const ids: string[] = page.hits.hits.flatMap(({ _source }) =>
      _source ? [_source.rule_id] : []
    );
    await syncBatch(client, rules, spaceId, ids, stats, true);
    after = ids.length === PAGE_SIZE ? ids.at(-1) : undefined;
  } while (after);
};

export const synchronizeInstalledRuleSearch = async ({
  client,
  repository,
  spaceId,
  ruleIds,
}: {
  client: ElasticsearchClient;
  repository: ISavedObjectsRepository;
  spaceId: string;
  ruleIds?: string[];
}): Promise<SyncStats> => {
  await ensureIndex(client);
  const stats = { checked: 0, indexed: 0, deleted: 0 };
  if (ruleIds?.length) {
    await syncBatch(client, repository, spaceId, [...new Set(ruleIds)], stats, false, true);
    return stats;
  }

  try {
    await reconcile(client, repository, spaceId, stats);
    await client.indices.refresh({ index: INDEX });
    await client.index({ index: INDEX, id: getStatusId(spaceId), document: { status: 'ready' } });
  } catch (error) {
    await client.index({ index: INDEX, id: getStatusId(spaceId), document: { status: 'error' } });
    throw error;
  }
  return stats;
};

export const searchInstalledRuleIndex = async (
  client: ElasticsearchClient,
  spaceId: string,
  ruleIds: string[],
  term: string
): Promise<string[]> => {
  if (ruleIds.length === 0) return [];
  const result = await client.search<Pick<SearchDocument, 'rule_id'>>({
    index: INDEX,
    size: 100,
    _source: ['rule_id'],
    query: {
      bool: {
        filter: [{ term: { space_id: spaceId } }, { terms: { rule_id: ruleIds } }],
        must: [{ semantic: { field: 'content', query: term } }],
      },
    },
  });
  return result.hits.hits.flatMap(({ _source }) => (_source ? [_source.rule_id] : []));
};
