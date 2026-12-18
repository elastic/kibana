/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { SecretAuthor, SecretMetadata, SecretsListResponse } from '@kbn/secrets';
import type { WorkflowsService } from '../../workflows_management_service';

/**
 * Resolves the authors of the secrets the caller may list as the internal user, so that callers
 * do not need `bulkGetUserProfiles`, and returns no more of a profile than the list shows; a failed
 * lookup resolves no author.
 */
export const resolveSecretAuthors = async (
  {
    workflowsService,
    logger,
  }: { workflowsService: Pick<WorkflowsService, 'getCoreStart'>; logger: Logger },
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
    const profiles = await userProfile.bulkGet<SecretAuthor['data']>({
      uids,
      dataPath: 'avatar',
    });
    return profiles.map(({ uid, user: { username, full_name: fullName }, data: { avatar } }) => ({
      uid,
      user: { username, full_name: fullName },
      data: { avatar },
    }));
  } catch (error) {
    logger.debug(`Failed to resolve secret authors: ${error.message}`);
    return [];
  }
};
