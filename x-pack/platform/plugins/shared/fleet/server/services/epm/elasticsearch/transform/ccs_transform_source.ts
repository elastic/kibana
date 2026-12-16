/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { isNonLocalIndexName } from '@kbn/es-query';

import { FLEET_ENDPOINT_PACKAGE } from '../../../../../common/constants';
import { TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY } from '../../../../../common/services/transform_remote_source';
import { appContextService } from '../../../app_context';
import { agentPolicyService } from '../../../agent_policy';

// The only transform that ships a cross-cluster (`*:`) source today is Elastic Defend's
// `metadata_united`. The strip below is scoped to it by package and name to keep the blast
// radius minimal — this is a temporary bridge until per-environment transform variants land
// (a `_meta.environments`-gated install). The fragment matches both the v1
// (`endpoint.metadata_united-…`) and v2 (`logs-endpoint.metadata_united-…`) ids.
const DEFEND_METADATA_UNITED_TRANSFORM_ID_FRAGMENT = 'endpoint.metadata_united-';

/**
 * Minimal shape of a transform being installed that this module needs. Kept structural so
 * this (temporary) module does not depend on `install.ts`.
 */
interface InstallableTransform {
  installationName: string;
  content: {
    source?: { index?: string | string[] };
    // Set by Fleet (`getESAssetMetadata`) before the transform is installed
    _meta?: Record<string, unknown> & { package?: { name?: string } };
  };
}

/**
 * Returns why the cross-cluster source indices are removed, or `undefined` when they are kept.
 */
const getRemoteSourceRemovalReason = async (
  transform: InstallableTransform,
  logger: Logger
): Promise<string | undefined> => {
  if (appContextService.getCloud()?.isServerlessEnabled) {
    return 'cross-cluster search is not supported on Serverless';
  }
  try {
    return (await agentPolicyService.isPackageUsingRemoteElasticsearchOutput(
      FLEET_ENDPOINT_PACKAGE
    ))
      ? undefined
      : 'no Elastic Defend policy uses a remote Elasticsearch output';
  } catch (error) {
    logger.warn(
      `Failed to check whether an Elastic Defend policy uses a remote Elasticsearch output for transform [${transform.installationName}]: ${error}`
    );
    return 'the check for an Elastic Defend policy using a remote Elasticsearch output failed';
  }
};

/**
 * Removes cross-cluster (`<remote>:<index>`) entries from the Defend `metadata_united`
 * transform's source unless they can be useful:
 * - On Serverless, cross-cluster search is unsupported and ES rejects such a transform,
 *   aborting the whole package install.
 * - On stateful, remotes are only searched when an Elastic Defend package policy uses a
 *   `remote_elasticsearch` output; otherwise a misbehaving remote (e.g. `skip_unavailable:
 *   false`) can break the transform for no benefit.
 * Removed entries are recorded in `_meta[TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY]` so
 * consumers can detect when the installed source no longer matches the current setup.
 */
export const removeUnusedRemoteClusterSourceIndices = async (
  transform: InstallableTransform,
  logger: Logger
): Promise<void> => {
  // The id fragment alone also matches other packages, e.g. an uploaded `my_endpoint`
  if (
    transform.content._meta?.package?.name !== FLEET_ENDPOINT_PACKAGE ||
    !transform.installationName.includes(DEFEND_METADATA_UNITED_TRANSFORM_ID_FRAGMENT)
  ) {
    return;
  }
  const source = transform.content?.source;
  if (!source?.index) {
    return;
  }
  const indices: string[] = Array.isArray(source.index) ? source.index : [source.index];
  const remoteIndices = indices.filter((index) => isNonLocalIndexName(index));
  const localIndices = indices.filter((index) => !isNonLocalIndexName(index));
  // Only rewrite when remotes were actually present and at least one local index
  // remains; a transform sourced solely from remote indices is a package error we
  // shouldn't silently turn into an empty (and invalid) source.
  if (remoteIndices.length === 0 || localIndices.length === 0) {
    return;
  }

  const reason = await getRemoteSourceRemovalReason(transform, logger);
  if (!reason) {
    return;
  }

  logger.info(
    `Removed cross-cluster source indices [${remoteIndices.join(', ')}] from transform [${
      transform.installationName
    }]: ${reason}.`
  );
  source.index = localIndices;
  transform.content._meta = {
    ...transform.content._meta,
    [TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY]: remoteIndices,
  };
};
