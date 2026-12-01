/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IClusterClient, KibanaRequest } from '@kbn/core/server';

/** Elasticsearch refusing the key (401, 403, 404) means it cannot be verified, not that a call failed. */
const isRefusal = (error: unknown): boolean => {
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500;
};

/**
 * Resolves when the Elasticsearch API key behind a task's fake request was created, in epoch
 * milliseconds.
 *
 * The request asks as the key itself: Elasticsearch lets a key read only its own details, and the
 * internal Kibana user is not allowed to read keys at all. Resolves to `undefined` when the answer
 * is unavailable: the request does not use an Elasticsearch API key, or Elasticsearch refuses it.
 * Callers must treat that as "not proven".
 *
 * A failure that may pass, such as an unavailable cluster or a cancelled request, is thrown, so the
 * caller can tell it from a key that cannot be verified.
 */
export const getApiKeyCreation = async (
  request: KibanaRequest,
  clusterClient: IClusterClient,
  signal?: AbortSignal
): Promise<number | undefined> => {
  try {
    const { security } = clusterClient.asScoped(request).asCurrentUser;
    const authentication = await security.authenticate({}, { signal });
    const keyId = authentication.api_key?.id;
    if (
      authentication.authentication_type !== 'api_key' ||
      authentication.api_key?.managed_by !== 'elasticsearch' ||
      !keyId
    ) {
      return undefined;
    }
    const { api_keys: keys } = await security.getApiKey({ id: keyId }, { signal });
    return keys.find(({ id }) => id === keyId)?.creation;
  } catch (error) {
    if (isRefusal(error)) {
      return undefined;
    }
    throw error;
  }
};
