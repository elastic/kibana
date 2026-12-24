/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkOperationContainer } from '@elastic/elasticsearch/lib/api/types';
import { createHash } from 'crypto';
import { chunk, sortBy } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { IPrebuiltRuleAssetsClient } from '../../../../prebuilt_rules/logic/rule_assets/prebuilt_rule_assets_client';
import type { RuleVersionSpecifier } from '../../../../prebuilt_rules/logic/rule_versions/rule_version_specifier';
import {
  RULE_SEARCH_FORMAT_VERSION,
  buildPrebuiltAssetSearchDocument,
} from './rule_search_document';
import {
  RULE_SEARCH_INDEX,
  deletePrebuiltAssetDocumentsNotIn,
  prebuiltAssetSearchDocumentId,
} from './rule_search_index';
import type { RuleSearchPrebuiltAssetDocument } from './rule_search_index';

const SYNC_BATCH_SIZE = 200;

export interface SyncPrebuiltRuleSearchResult {
  rulesCompared: number;
  documentsWritten: number;
  documentsVersionUpdated: number;
  documentsDeleted: number;
  modelCalls: number;
  catalogHash?: string;
}

type DocumentVersion = Pick<
  RuleSearchPrebuiltAssetDocument,
  'version' | 'text_hash' | 'format_version'
>;

type RuleSearchBulkEntry =
  | { action: 'index'; id: string; document: RuleSearchPrebuiltAssetDocument }
  | { action: 'update'; id: string; doc: { version: number; format_version: number } };

const buildBulkEntries = async (
  esClient: ElasticsearchClient,
  ruleAssetsClient: IPrebuiltRuleAssetsClient,
  versions: RuleVersionSpecifier[],
  signal: AbortSignal
): Promise<RuleSearchBulkEntry[]> => {
  const { docs } = await esClient.mget<DocumentVersion>(
    {
      index: RULE_SEARCH_INDEX,
      ids: versions.map(({ rule_id: ruleId }) => prebuiltAssetSearchDocumentId(ruleId)),
      _source: ['version', 'text_hash', 'format_version'],
    },
    { signal }
  );
  const existing = new Map<string, DocumentVersion>();
  for (const doc of docs) {
    if ('error' in doc) {
      throw new Error(`Could not read rule search document ${doc._id}: ${doc.error.reason}`);
    }
    if (doc.found && doc._source) {
      existing.set(doc._id, doc._source);
    }
  }

  const changed = versions.filter(({ rule_id: ruleId, version }) => {
    const doc = existing.get(prebuiltAssetSearchDocumentId(ruleId));
    return doc?.version !== version || doc.format_version !== RULE_SEARCH_FORMAT_VERSION;
  });
  if (changed.length === 0) {
    return [];
  }

  const { assets } = await ruleAssetsClient.fetchAssetsByVersion(changed);
  return assets.map((asset): RuleSearchBulkEntry => {
    const document = buildPrebuiltAssetSearchDocument(asset);
    const id = prebuiltAssetSearchDocumentId(asset.rule_id);
    const previous = existing.get(id);
    if (previous?.text_hash !== document.text_hash) {
      return { action: 'index', id, document };
    }
    // Omit text from the partial update so Elasticsearch keeps the embedding.
    const { version, format_version: formatVersion } = document;
    return { action: 'update', id, doc: { version, format_version: formatVersion } };
  });
};

const writeRuleSearchDocuments = async (
  esClient: ElasticsearchClient,
  entries: RuleSearchBulkEntry[],
  signal: AbortSignal
): Promise<void> => {
  if (entries.length === 0) {
    return;
  }
  const response = await esClient.bulk(
    {
      index: RULE_SEARCH_INDEX,
      operations: entries.flatMap((entry): Array<BulkOperationContainer | object> =>
        entry.action === 'index'
          ? [{ index: { _id: entry.id } }, entry.document]
          : [{ update: { _id: entry.id } }, { doc: entry.doc }]
      ),
    },
    { signal }
  );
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

export const syncPrebuiltRuleSearch = async ({
  ruleAssetsClient,
  esClient,
  signal,
  deadline,
  previousHash,
}: {
  ruleAssetsClient: IPrebuiltRuleAssetsClient;
  esClient: ElasticsearchClient;
  signal: AbortSignal;
  deadline: number;
  previousHash?: string;
}): Promise<SyncPrebuiltRuleSearchResult> => {
  let rulesCompared = 0;
  let documentsWritten = 0;
  let documentsVersionUpdated = 0;
  let modelCalls = 0;
  const result = (catalogHash?: string, documentsDeleted = 0): SyncPrebuiltRuleSearchResult => ({
    rulesCompared,
    documentsWritten,
    documentsVersionUpdated,
    documentsDeleted,
    catalogHash,
    modelCalls,
  });
  const isOverBudget = () => signal.aborted || Date.now() >= deadline;
  if (isOverBudget()) {
    return result();
  }
  const latestVersions = sortBy(await ruleAssetsClient.fetchLatestVersions(), 'rule_id');
  const hash = createHash('sha256')
    .update(JSON.stringify(latestVersions.map(({ rule_id: id, version }) => [id, version])))
    .digest('hex');
  if (hash === previousHash) {
    return result(hash);
  }

  for (const batch of chunk(latestVersions, SYNC_BATCH_SIZE)) {
    if (isOverBudget()) {
      return result();
    }
    const entries = await buildBulkEntries(esClient, ruleAssetsClient, batch, signal);
    await writeRuleSearchDocuments(esClient, entries, signal);
    const written = entries.filter(({ action }) => action === 'index').length;
    if (written > 0) {
      modelCalls++;
    }
    documentsWritten += written;
    documentsVersionUpdated += entries.length - written;
    rulesCompared += batch.length;
  }
  if (isOverBudget()) {
    return result();
  }

  const documentsDeleted = await deletePrebuiltAssetDocumentsNotIn(
    esClient,
    latestVersions.map(({ rule_id: ruleId }) => ruleId),
    signal
  );
  return result(hash, documentsDeleted);
};
