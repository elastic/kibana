/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecretMetadata, SecretsListResponse } from '@kbn/secrets';
import type { SecretsRouteDependencies } from './types';

/**
 * Resolves the authors of the secrets the caller may list as the internal user, so that callers
 * do not need `bulkGetUserProfiles`; a failed lookup resolves no author.
 */
export const resolveSecretAuthors = async (
  { workflowsService, logger }: Pick<SecretsRouteDependencies, 'workflowsService' | 'logger'>,
  secrets: readonly SecretMetadata[]
): Promise<SecretsListResponse['authors']> => {
  const uids = new Set(
    secrets.flatMap(({ createdBy, updatedBy }) =>
      [createdBy, updatedBy].filter((uid) => uid !== null)
    )
  );
  if (uids.size === 0) {
    return [];
  }

  try {
    const { userProfile } = await workflowsService.getCoreStart();
    return await userProfile.bulkGet({ uids, dataPath: 'avatar' });
  } catch (error) {
    logger.debug(`Failed to resolve secret authors: ${error.message}`);
    return [];
  }
};
