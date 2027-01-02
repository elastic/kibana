/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import type { Logger } from '@kbn/core/server';
import {
  MAX_EARS_REVOKE_BATCH_SIZE,
  requestEarsRevoke,
  requestEarsRevokeBatch,
} from './request_ears_revoke';
import { EarsRequestError } from './ears_request_error';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import type { OAuthPersonalCredentials } from '../../types';

const SINGLE_REVOKE_CONCURRENCY = 10;

interface TokenOutcome {
  earsRequestId?: string;
  error?: unknown;
}

export interface EarsCredentialsRevokeResult {
  earsRequestIds: string[];
  errors: unknown[];
}

// The stored access token is formatted as "<tokenType> <token>" (e.g. "Bearer abc123").
const stripTokenTypePrefix = (accessToken: string): string => {
  const spaceIndex = accessToken.indexOf(' ');
  return spaceIndex === -1 ? accessToken : accessToken.slice(spaceIndex + 1);
};

const getEarsRequestIdFromError = (error: unknown): string | undefined =>
  error instanceof EarsRequestError ? error.earsRequestId : undefined;

const isBatchEndpointMissing = (error: unknown): boolean =>
  error instanceof EarsRequestError && error.status === 404;

// A 5xx, timeout or network error says nothing about the individual tokens, so they get retried one by one.
const isTransientBatchFailure = (error: unknown): boolean =>
  !(error instanceof EarsRequestError) || error.status >= 500;

const chunk = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

const revokeTokensIndividually = async ({
  provider,
  tokens,
  configurationUtilities,
  logger,
}: {
  provider: string;
  tokens: string[];
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}): Promise<TokenOutcome[]> => {
  const limit = pLimit(SINGLE_REVOKE_CONCURRENCY);
  const results = await Promise.allSettled(
    tokens.map((token) =>
      limit(() => requestEarsRevoke(provider, logger, { token }, configurationUtilities))
    )
  );

  return results.map((result) =>
    result.status === 'fulfilled'
      ? { earsRequestId: result.value.earsRequestId }
      : { earsRequestId: getEarsRequestIdFromError(result.reason), error: result.reason }
  );
};

/**
 * Revokes the tokens of every credentials entry via EARS in batches (one at a time when EARS has no batch endpoint or fails transiently) and returns one result per entry; never rejects.
 */
export const revokeEarsCredentialsBatch = async ({
  provider,
  credentialsList,
  configurationUtilities,
  logger,
}: {
  provider: string;
  credentialsList: OAuthPersonalCredentials[];
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}): Promise<EarsCredentialsRevokeResult[]> => {
  const tokenEntries = credentialsList.flatMap((credentials, credentialsIndex) =>
    (
      [
        {
          kind: 'access',
          token: credentials.accessToken
            ? stripTokenTypePrefix(credentials.accessToken)
            : undefined,
        },
        { kind: 'refresh', token: credentials.refreshToken },
      ] as const
    ).flatMap(({ kind, token }) => (token ? [{ token, kind, credentialsIndex }] : []))
  );

  const outcomes: TokenOutcome[] = [];
  let batchEndpointMissing = false;

  for (const entries of chunk(tokenEntries, MAX_EARS_REVOKE_BATCH_SIZE)) {
    const tokens = entries.map(({ token }) => token);

    if (!batchEndpointMissing) {
      try {
        const { earsRequestId, statuses } = await requestEarsRevokeBatch(
          provider,
          logger,
          { tokens },
          configurationUtilities
        );
        outcomes.push(
          ...statuses.map((status, batchIndex): TokenOutcome => {
            if (status === 'error') {
              return {
                earsRequestId,
                error: new Error(
                  `The provider failed to revoke the ${entries[batchIndex].kind} token (batch index ${batchIndex})`
                ),
              };
            }
            return { earsRequestId };
          })
        );
        continue;
      } catch (error) {
        if (isBatchEndpointMissing(error)) {
          batchEndpointMissing = true;
          logger.debug(
            'EARS has no batch revoke endpoint (HTTP 404); revoking the remaining tokens one at a time.'
          );
        } else if (isTransientBatchFailure(error)) {
          logger.debug(
            'EARS batch revoke failed transiently; revoking this batch one token at a time.'
          );
        } else {
          outcomes.push(
            ...tokens.map(() => ({ earsRequestId: getEarsRequestIdFromError(error), error }))
          );
          continue;
        }
      }
    }

    outcomes.push(
      ...(await revokeTokensIndividually({ provider, tokens, configurationUtilities, logger }))
    );
  }

  const results: EarsCredentialsRevokeResult[] = credentialsList.map(() => ({
    earsRequestIds: [],
    errors: [],
  }));
  for (const [i, { credentialsIndex }] of tokenEntries.entries()) {
    const { earsRequestId, error } = outcomes[i];
    const result = results[credentialsIndex];
    if (earsRequestId && !result.earsRequestIds.includes(earsRequestId)) {
      result.earsRequestIds.push(earsRequestId);
    }
    if (error !== undefined) {
      result.errors.push(error);
    }
  }
  return results;
};
