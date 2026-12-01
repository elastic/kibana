/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IClusterClient, KibanaRequest } from '@kbn/core/server';

/**
 * Resolves when the Elasticsearch API key behind a task's fake request was created, in epoch
 * milliseconds.
 *
 * The request asks as the key itself: Elasticsearch lets a key read only its own details, and the
 * internal Kibana user is not allowed to read keys at all. Resolves to `undefined`, never
 * throws, when the answer is unavailable (the request does not use an Elasticsearch API key, or
 * Elasticsearch refuses). Callers must treat that as "not proven".
 */
export const getApiKeyCreation = async (
  request: KibanaRequest,
  clusterClient: IClusterClient
): Promise<number | undefined> => {
  try {
    const { security } = clusterClient.asScoped(request).asCurrentUser;
    const authentication = await security.authenticate();
    const keyId = authentication.api_key?.id;
    if (
      authentication.authentication_type !== 'api_key' ||
      authentication.api_key?.managed_by !== 'elasticsearch' ||
      !keyId
    ) {
      return undefined;
    }
    const { api_keys: keys } = await security.getApiKey({ id: keyId });
    return keys.find(({ id }) => id === keyId)?.creation;
  } catch (error) {
    return undefined;
  }
};
