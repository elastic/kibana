/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../../logic/rule_assets/prebuilt_rule_assets_type';
import { getPrebuiltRuleAssetId } from '../../logic/rule_assets/prebuilt_rule_assets_client/utils';
import {
  validateDeprecatedRuleAsset,
  validatePrebuiltRuleAsset,
} from '../../logic/rule_assets/prebuilt_rule_assets_validation';
import type { PrebuiltRuleAsset } from '../../model/rule_assets/prebuilt_rule_asset';
import type { DeprecatedPrebuiltRuleAsset } from '../../model/rule_assets/deprecated_prebuilt_rule_asset';
import type { ContentChange } from '../content_source';

export const SYNC_BATCH_SIZE = 500;

export type AssetsWriteClient = Pick<SavedObjectsClientContract, 'bulkCreate' | 'bulkDelete'>;

export interface BatchWriter {
  readonly upserted: number;
  readonly deleted: number;
  /** Saved objects bulk requests sent. */
  readonly requests: number;
  add(change: ContentChange): Promise<void>;
  flush(): Promise<void>;
}

export function createBatchWriter(savedObjectsClient: AssetsWriteClient): BatchWriter {
  let upserts: Array<{ id: string; attributes: Record<string, unknown> }> = [];
  let revokes: Array<{ type: string; id: string }> = [];
  const counters = { upserted: 0, deleted: 0, requests: 0 };

  async function flushUpserts(): Promise<void> {
    if (upserts.length === 0) {
      return;
    }

    const batch = upserts;

    upserts = [];

    counters.requests += 1;

    const { saved_objects: results } = await savedObjectsClient.bulkCreate(
      batch.map(({ id, attributes }) => ({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id,
        attributes,
      })),
      { overwrite: true }
    );

    for (const result of results) {
      if ('error' in result && result.error) {
        throw new Error(`Cannot write rule asset "${result.id}": ${result.error.message}`);
      }
    }

    counters.upserted += batch.length;
  }

  async function flushRevokes(): Promise<void> {
    if (revokes.length === 0) {
      return;
    }

    const batch = revokes;

    revokes = [];

    counters.requests += 1;

    const { statuses } = await savedObjectsClient.bulkDelete(batch, { force: true });
    const failed = statuses.find((status) => !status.success && status.error?.statusCode !== 404);

    if (failed?.error) {
      throw new Error(`Cannot delete rule asset "${failed.id}": ${failed.error.message}`);
    }

    counters.deleted += batch.length;
  }

  return {
    get upserted() {
      return counters.upserted;
    },
    get deleted() {
      return counters.deleted;
    },
    get requests() {
      return counters.requests;
    },

    async add(change: ContentChange): Promise<void> {
      if (change.type === 'upsert') {
        await flushRevokes();
        upserts.push({
          id: getPrebuiltRuleAssetId(change.ruleId, change.version),
          attributes: validateBody(change.body),
        });

        if (upserts.length >= SYNC_BATCH_SIZE) {
          await flushUpserts();
        }

        return;
      }

      // A revoke must land after every upsert that came before it.
      await flushUpserts();
      revokes.push({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id: getPrebuiltRuleAssetId(change.ruleId, change.version),
      });

      if (revokes.length >= SYNC_BATCH_SIZE) {
        await flushRevokes();
      }
    },

    async flush(): Promise<void> {
      await flushUpserts();
      await flushRevokes();
    },
  };
}

/**
 * Validates a body the way assets are validated before use today and stores it as received:
 * validation must not rewrite what the publisher signed.
 */
function validateBody(body: Record<string, unknown>): Record<string, unknown> {
  if (body.deprecated === true) {
    validateDeprecatedRuleAsset(body as unknown as DeprecatedPrebuiltRuleAsset);
  } else {
    validatePrebuiltRuleAsset(body as unknown as PrebuiltRuleAsset);
  }

  return body;
}
