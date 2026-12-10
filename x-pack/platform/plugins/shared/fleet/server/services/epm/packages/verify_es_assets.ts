/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';

import type { ElasticsearchClient } from '@kbn/core/server';
import pMap from 'p-map';

import type { AssetVerificationMode } from '../../../../common/types';
import type { EsAssetReference, InstallType } from '../../../types';
import { appContextService } from '../../app_context';
import { ElasticsearchAssetType } from '../../../types';
import { isUserSettingsTemplate } from '../elasticsearch/template/utils';

/**
 * Assets are verified right after they are written, so a clean 404 is often just read-after-write
 * lag (cluster-state propagation for templates/pipelines/ILM) rather than a real install failure.
 * We re-check only the still-missing assets a few times before declaring them missing.
 */
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 2000;

export interface VerifyEsAssetsOptions {
  maxAttempts?: number;
  retryDelayMs?: number;
  /**
   * How to count an asset whose check fails with an error other than a 404. Defaults to present,
   * to avoid failing installs on transient errors. The pre-install baseline counts them as missing,
   * so a stale reference hit by a transient error is not enforced after the install.
   */
  treatErrorsAsMissing?: boolean;
}

/**
 * Checks whether a single ES asset exists. Returns true if the asset is present, false if it is
 * definitively absent (404). Throws on unexpected errors so callers can decide whether to treat
 * those as missing or present.
 */
async function esAssetExists(
  esClient: ElasticsearchClient,
  { id, type }: EsAssetReference
): Promise<boolean> {
  switch (type) {
    case ElasticsearchAssetType.componentTemplate: {
      // `@custom` component templates are placeholders reserved for user customization and are
      // intentionally never created in ES at install time (see installDataStreamComponentTemplates).
      // Their absence is expected, not a failed install.
      if (isUserSettingsTemplate(id)) {
        return true;
      }
      return esClient.cluster.existsComponentTemplate({ name: id });
    }
    case ElasticsearchAssetType.ingestPipeline: {
      const res = await esClient.ingest.getPipeline({ id }, { ignore: [404], meta: true });
      return res.statusCode !== 404;
    }
    case ElasticsearchAssetType.indexTemplate: {
      return esClient.indices.existsIndexTemplate({ name: id });
    }
    case ElasticsearchAssetType.transform: {
      const res = await esClient.transform.getTransform(
        { transform_id: id },
        { ignore: [404], meta: true }
      );
      return res.statusCode !== 404;
    }
    case ElasticsearchAssetType.ilmPolicy:
    case ElasticsearchAssetType.dataStreamIlmPolicy: {
      const res = await esClient.ilm.getLifecycle({ name: id }, { ignore: [404], meta: true });
      return res.statusCode !== 404;
    }
    case ElasticsearchAssetType.mlModel: {
      const res = await esClient.ml.getTrainedModels(
        { model_id: id },
        { ignore: [404], meta: true }
      );
      return res.statusCode !== 404;
    }
    default:
      // index, esqlView, knowledgeBase — not verifiable here; treat as present to avoid false failures
      return true;
  }
}

export const getEsAssetRefKey = ({ type, id }: Pick<EsAssetReference, 'type' | 'id'>) =>
  `${type}:${id}`;

/**
 * Resolves how the post-install asset verification behaves for one install.
 * The `xpack.fleet.internal.assetVerification` setting applies to every install, including the ones
 * run by Fleet setup. `skipAssetVerification` (install API) and rollbacks only downgrade it to warn.
 */
export function resolveAssetVerificationMode({
  skipAssetVerification,
  installType,
}: {
  skipAssetVerification?: boolean;
  installType?: InstallType;
}): AssetVerificationMode {
  const configuredMode = appContextService.getConfig()?.internal?.assetVerification ?? 'enforce';
  if (configuredMode === 'off') {
    return 'off';
  }
  // A rollback restores a version that was installed before, it must never fail on verification.
  if (skipAssetVerification || installType === 'rollback') {
    return 'warn';
  }
  return configuredMode;
}

/**
 * Returns the subset of `refs` whose corresponding ES assets do not exist.
 * Per-asset errors are treated as "present" (logged but not surfaced as missing) to prevent
 * transient ES errors from triggering spurious install failures. Missing assets are re-checked
 * with a short backoff to absorb read-after-write lag right after installation.
 */
export async function verifyEsAssetsExist(
  esClient: ElasticsearchClient,
  refs: EsAssetReference[],
  logger: { warn: (msg: string) => void },
  options: VerifyEsAssetsOptions = {}
): Promise<EsAssetReference[]> {
  const {
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    treatErrorsAsMissing = false,
  } = options;

  let toCheck = refs;
  let missing: EsAssetReference[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    missing = await checkAssets(esClient, toCheck, logger, treatErrorsAsMissing);
    if (missing.length === 0) {
      return [];
    }

    if (attempt < maxAttempts) {
      logger.warn(
        `verifyEsAssetsExist: ${missing.length} asset(s) missing on attempt ${attempt}/${maxAttempts}, retrying in ${retryDelayMs}ms`
      );
      // Only the still-missing assets need re-checking; present ones won't disappear.
      toCheck = missing;
      await delay(retryDelayMs);
    }
  }

  return missing;
}

async function checkAssets(
  esClient: ElasticsearchClient,
  refs: EsAssetReference[],
  logger: { warn: (msg: string) => void },
  treatErrorsAsMissing: boolean
): Promise<EsAssetReference[]> {
  const results = await pMap(
    refs,
    async (ref) => {
      try {
        const exists = await esAssetExists(esClient, ref);
        return { ref, exists };
      } catch (err) {
        logger.warn(
          `verifyEsAssetsExist: unexpected error checking ${ref.type} "${ref.id}", treating as ${
            treatErrorsAsMissing ? 'missing' : 'present'
          }: ${err?.message}`
        );
        return { ref, exists: !treatErrorsAsMissing };
      }
    },
    { concurrency: 10 }
  );

  return results.filter(({ exists }) => !exists).map(({ ref }) => ref);
}
