/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchServiceStart } from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { getUiamApiKeySecret } from '@kbn/task-manager-plugin/server';

/**
 * What Elasticsearch answers when UIAM authenticates a Cloud API key that has no role on the
 * project. The project id follows the phrase, so it is not part of it.
 */
const UNAUTHORIZED_CLOUD_API_KEY_PHRASE = 'failed to authorize cloud API key';

export type UiamApiKeyProbeResult =
  /** Elasticsearch accepts the key. */
  | { outcome: 'authorized' }
  /** The key authenticates but has no role on the project. */
  | { outcome: 'unauthorized'; message: string }
  /** The key does not authenticate: it is missing, revoked or expired. */
  | { outcome: 'unauthenticated'; message: string }
  /** The test itself failed, so it says nothing about the key. */
  | { outcome: 'error'; message: string };

export interface ProbeUiamApiKeyParams {
  elasticsearch: ElasticsearchServiceStart;
  /** The key as stored on the rule: `base64(id:essu_…)` or a raw `essu_…` secret. */
  uiamApiKey: string;
  signal: AbortSignal;
  /** How many more times to test a key that does not authenticate. */
  retriesWhenUnauthenticated?: number;
  retryDelayMs?: number;
}

const toProbeResult = (error: unknown): UiamApiKeyProbeResult => {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof errors.ResponseError)) {
    return { outcome: 'error', message };
  }
  if (error.statusCode === 401) {
    return { outcome: 'unauthenticated', message };
  }
  // The reason can sit on the error, its cause or its root causes, depending on how
  // Elasticsearch wraps it, so the whole body is searched.
  const isUnauthorizedCloudApiKey =
    error.statusCode === 403 &&
    `${message} ${JSON.stringify(error.body ?? '')}`.includes(UNAUTHORIZED_CLOUD_API_KEY_PHRASE);

  return isUnauthorizedCloudApiKey
    ? { outcome: 'unauthorized', message }
    : { outcome: 'error', message };
};

/**
 * Tests a UIAM API key by authenticating with it against Elasticsearch, the same way a rule run
 * presents it.
 */
export const probeUiamApiKey = async ({
  elasticsearch,
  uiamApiKey,
  signal,
  retriesWhenUnauthenticated = 0,
  retryDelayMs = 0,
}: ProbeUiamApiKeyParams): Promise<UiamApiKeyProbeResult> => {
  const fakeRequest = kibanaRequestFactory({
    headers: { authorization: `ApiKey ${getUiamApiKeySecret(uiamApiKey)}` },
  });
  const client = elasticsearch.client.asScoped(fakeRequest).asCurrentUser;

  let result: UiamApiKeyProbeResult = { outcome: 'error', message: 'The key was not tested' };
  for (let attempt = 0; attempt <= retriesWhenUnauthenticated; attempt++) {
    try {
      if (attempt > 0) {
        await sleep(retryDelayMs, undefined, { signal });
      }
      await client.security.authenticate({}, { signal });
      return { outcome: 'authorized' };
    } catch (error) {
      result = toProbeResult(error);
      if (result.outcome !== 'unauthenticated') {
        return result;
      }
    }
  }
  return result;
};
