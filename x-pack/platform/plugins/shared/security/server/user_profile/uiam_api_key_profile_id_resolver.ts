/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IClusterClient, KibanaRequest, Logger } from '@kbn/core/server';

import { getCloudUserProfileId } from './cloud_user_profile_id';
import { getErrorStatusCode } from '../errors';
import type { UiamServicePublic } from '../uiam';

interface UiamApiKeyProfileIdResolverParams {
  uiam: UiamServicePublic;
  clusterClient: IClusterClient;
  logger: Logger;
}

export type UiamApiKeyProfileIdResolver = (request: KibanaRequest) => Promise<string | undefined>;

/**
 * Creates a function that resolves the profile ID of the user who created the UIAM API key a
 * request carries, as {@link UiamServicePublic.getApiKeyCreator} reports it. The ID is not
 * available for a key created by another API key or by an organization service account, or for a
 * key that no longer authenticates. Any other failure throws, so that a caller can tell a failed
 * lookup from a key that no user created.
 */
export const createUiamApiKeyProfileIdResolver = ({
  uiam,
  clusterClient,
  logger,
}: UiamApiKeyProfileIdResolverParams): UiamApiKeyProfileIdResolver => {
  return async (request) => {
    try {
      const creator = await uiam.getApiKeyCreator(request);
      if (creator?.type !== 'user') {
        logger.debug(`UIAM reported no user creator for the API key, cannot retrieve profile id.`);
        return undefined;
      }

      // A fake request reaches here without its key being authenticated, and the cached creator
      // would outlive a revoked or expired key, so Elasticsearch checks the key before the creator
      // is trusted. Checking only now spares the call when there is no profile id to return.
      if (request.isFakeRequest) {
        await clusterClient.asScoped(request).asCurrentUser.security.authenticate();
      }

      return getCloudUserProfileId(creator.user_id);
    } catch (error) {
      // A task can outlive its key, so a key that no longer authenticates is expected.
      if (getErrorStatusCode(error) === 401) {
        logger.debug(`The UIAM API key no longer authenticates, cannot retrieve profile id.`);
        return undefined;
      }
      throw error;
    }
  };
};
