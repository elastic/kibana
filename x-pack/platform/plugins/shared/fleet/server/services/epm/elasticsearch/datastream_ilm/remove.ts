/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';

import pMap from 'p-map';

import { appContextService } from '../../../app_context';
import { MAX_CONCURRENT_ILM_POLICIES_OPERATIONS } from '../../../../constants';
import { retryTransientEsErrors } from '../retry';

// Fleet writes every policy it installs with this metadata, so it tells a policy created for the
// package apart from one that merely has the same name.
const isPolicyOfPackage = (
  policy: { _meta?: Record<string, any> } | undefined,
  packageName: string
): boolean => policy?._meta?.managed_by === 'fleet' && policy?._meta?.package?.name === packageName;

const isNotFoundError = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } } | undefined)?.meta?.statusCode === 404;

/**
 * Deletes the ILM policies a package recorded as its own, but only the ones Fleet created for
 * that package. A recorded name proves nothing on its own: a package records the names of its
 * policies before it writes them, so the name of a policy that already existed (and was not
 * created for the package) can end up recorded, and deleting it would remove a policy that
 * belongs to someone else.
 *
 * The check is not allowed to fail an uninstall or an upgrade: when the policy cannot be looked up
 * (after retrying transient errors), it is skipped and a warning is logged. Nothing is deleted,
 * which is the safe way to fail.
 */
export const deleteIlms = async (
  esClient: ElasticsearchClient,
  ilmPolicyIds: string[],
  packageName: string
) => {
  const logger = appContextService.getLogger();

  await pMap(
    ilmPolicyIds,
    async (ilmPolicyId) => {
      let policy: { _meta?: Record<string, any> } | undefined;
      try {
        const response = await retryTransientEsErrors(
          () => esClient.ilm.getLifecycle({ name: ilmPolicyId }),
          { logger }
        );
        policy = response[ilmPolicyId]?.policy;
      } catch (err) {
        if (!isNotFoundError(err)) {
          logger.warn(
            `Not deleting ilm policy ${ilmPolicyId}: could not check which package created it: ${
              (err as Error)?.message ?? err
            }`
          );
        }
        return;
      }

      if (policy === undefined) {
        // Already gone, nothing to delete.
        return;
      }

      if (!isPolicyOfPackage(policy, packageName)) {
        logger.warn(
          `Not deleting ilm policy ${ilmPolicyId}: it was not created by package ${packageName}`
        );
        return;
      }

      await esClient.transport.request(
        {
          method: 'DELETE',
          path: `_ilm/policy/${encodeURIComponent(ilmPolicyId)}`,
        },
        {
          ignore: [404, 400],
        }
      );
      logger.debug(`Deleted ilm policy with id: ${ilmPolicyId}`);
    },
    {
      concurrency: MAX_CONCURRENT_ILM_POLICIES_OPERATIONS,
    }
  );
};
