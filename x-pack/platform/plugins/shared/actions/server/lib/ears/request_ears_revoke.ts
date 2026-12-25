/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import { z, lazySchema } from '@kbn/zod/v4';
import { stableStringify } from '@kbn/std';
import type { Logger } from '@kbn/core/server';
import { getEarsEndpointsForProvider, resolveEarsUrl } from './url';
import { request } from '../axios_utils';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { EarsRequestError, getEarsRedirectError, getEarsRequestId } from './ears_request_error';

export interface EarsRevokeTokenRequestParams {
  token: string;
}

export interface EarsRevokeBatchRequestParams {
  tokens: string[];
}

/** The most tokens EARS accepts in one revoke-batch request. */
export const MAX_EARS_REVOKE_BATCH_SIZE = 100;

export type EarsRevokeBatchStatus = 'revoked' | 'not_found' | 'error';

const isEarsRevokeBatchStatus = (status: string): status is EarsRevokeBatchStatus =>
  status === 'revoked' || status === 'not_found' || status === 'error';

const MAX_EARS_REVOKE_STATUS_LENGTH = 64;

// EARS revokes a batch token by token at the provider, so it can take longer than a single revoke.
const EARS_REVOKE_BATCH_TIMEOUT_MS = 60000;

const revokeBatchResponseSchema = lazySchema(() =>
  z.object({
    results: z
      .array(
        z.object({
          index: z.number().int(),
          status: z.string().max(MAX_EARS_REVOKE_STATUS_LENGTH),
        })
      )
      .max(MAX_EARS_REVOKE_BATCH_SIZE),
  })
);

const postToEarsRevoke = async ({
  url,
  data,
  timeout,
  logger,
  configurationUtilities,
}: {
  url: string;
  data: EarsRevokeTokenRequestParams | EarsRevokeBatchRequestParams;
  timeout?: number;
  logger: Logger;
  configurationUtilities: ActionsConfigurationUtilities;
}) => {
  const res = await request({
    axios: axios.create(),
    url,
    method: 'post',
    logger,
    data,
    headers: {
      'Content-Type': 'application/json',
    },
    configurationUtilities,
    sslOverrides: configurationUtilities.getEARSSSLSettings(),
    timeout,
    // The body carries the tokens being revoked; never resend it to a redirect target.
    maxRedirects: 0,
    validateStatus: () => true,
  });

  const earsRequestId = getEarsRequestId(res.headers);

  const redirectError = getEarsRedirectError(res.status, earsRequestId);
  if (redirectError) {
    logger.warn(redirectError.message);
    throw redirectError;
  }

  return { res, earsRequestId };
};

/**
 * Revoke a token (access or refresh) via the EARS revoke endpoint.
 *
 * EARS uses a JSON request body with `{ token }` and forwards the request to
 * the provider's own revoke endpoint (e.g. Google's `https://oauth2.googleapis.com/revoke`).
 * This is best-effort: callers should not let a revoke failure block local token deletion.
 */
export async function requestEarsRevoke(
  provider: string,
  logger: Logger,
  params: EarsRevokeTokenRequestParams,
  configurationUtilities: ActionsConfigurationUtilities
): Promise<{ earsRequestId?: string }> {
  const { revokeEndpoint: earsRevokePath } = getEarsEndpointsForProvider(provider);
  const revokeUrl = resolveEarsUrl(earsRevokePath, configurationUtilities.getEarsUrl());

  const { res, earsRequestId } = await postToEarsRevoke({
    url: revokeUrl,
    data: { token: params.token },
    logger,
    configurationUtilities,
  });

  if (res.status !== 200) {
    const errString = stableStringify(res.data);
    logger.debug(`error thrown revoking a token from EARS ${revokeUrl}: ${errString}`);
    throw new EarsRequestError({
      message: 'Failed to revoke token via auth redirect service',
      status: res.status,
      earsRequestId,
    });
  }

  return { earsRequestId };
}

const parseRevokeBatchStatuses = (
  data: unknown,
  tokenCount: number
): EarsRevokeBatchStatus[] | undefined => {
  const parsed = revokeBatchResponseSchema.safeParse(data);
  if (!parsed.success || parsed.data.results.length !== tokenCount) {
    return undefined;
  }

  const statuses: Array<EarsRevokeBatchStatus | undefined> = new Array(tokenCount).fill(undefined);
  for (const { index, status } of parsed.data.results) {
    if (index < 0 || index >= tokenCount || statuses[index] !== undefined) {
      return undefined;
    }
    statuses[index] = isEarsRevokeBatchStatus(status) ? status : 'error';
  }

  return statuses.every((status): status is EarsRevokeBatchStatus => status !== undefined)
    ? statuses
    : undefined;
};

/**
 * Revokes up to MAX_EARS_REVOKE_BATCH_SIZE tokens via the EARS revoke-batch endpoint and resolves with one status per token, in request order.
 */
export async function requestEarsRevokeBatch(
  provider: string,
  logger: Logger,
  params: EarsRevokeBatchRequestParams,
  configurationUtilities: ActionsConfigurationUtilities
): Promise<{ earsRequestId?: string; statuses: EarsRevokeBatchStatus[] }> {
  const { tokens } = params;
  if (tokens.length === 0 || tokens.length > MAX_EARS_REVOKE_BATCH_SIZE) {
    throw new Error(
      `A revoke batch must hold between 1 and ${MAX_EARS_REVOKE_BATCH_SIZE} tokens, got ${tokens.length}`
    );
  }

  const { revokeBatchEndpoint } = getEarsEndpointsForProvider(provider);
  const revokeBatchUrl = resolveEarsUrl(revokeBatchEndpoint, configurationUtilities.getEarsUrl());

  const { res, earsRequestId } = await postToEarsRevoke({
    url: revokeBatchUrl,
    data: { tokens },
    timeout: EARS_REVOKE_BATCH_TIMEOUT_MS,
    logger,
    configurationUtilities,
  });

  if (res.status !== 200) {
    const errString = stableStringify(res.data);
    logger.debug(`error thrown batch revoking tokens from EARS ${revokeBatchUrl}: ${errString}`);
    throw new EarsRequestError({
      message: 'Failed to batch revoke tokens via auth redirect service',
      status: res.status,
      earsRequestId,
    });
  }

  const statuses = parseRevokeBatchStatuses(res.data, tokens.length);
  if (!statuses) {
    throw new EarsRequestError({
      message: 'Auth redirect service returned an unexpected batch revoke response',
      status: res.status,
      earsRequestId,
    });
  }

  return { earsRequestId, statuses };
}
