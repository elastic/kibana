/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { Logger } from '@kbn/core/server';
import type { WorkloadIdentityService } from '@kbn/cloud-plugin/server';
import type { AwsIdentityFederationGetTokenOpts } from '@kbn/connector-specs';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import type { ConnectorTokenClientContract } from '../../types';
import { getCustomAgents } from '../get_custom_agents';

/** Audience of the issuer token AWS STS validates. */
export const AWS_STS_AUDIENCE = 'sts.amazonaws.com';
/** Connector token store type under which the serialized temporary credentials are cached. */
export const AWS_STS_TOKEN_TYPE = 'aws_sts';

const STS_ENDPOINT = 'https://sts.amazonaws.com/';
const STS_API_VERSION = '2011-06-15';
const STS_REQUEST_TIMEOUT_MS = 10_000;
/** Cached credentials are replaced this long before STS says they expire. */
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;
const MAX_ROLE_SESSION_NAME_LENGTH = 64;

/** Temporary AWS credentials as the auth type consumes them (see `AwsTemporaryCredentials` in the specs package). */
export interface AwsFederatedCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** ISO 8601 */
  expiration: string;
}

interface StsCredentials {
  AccessKeyId?: string;
  SecretAccessKey?: string;
  SessionToken?: string;
  /** STS returns epoch seconds in its JSON representation. */
  Expiration?: number | string;
}

interface StsAssumeRoleWithWebIdentityResponse {
  AssumeRoleWithWebIdentityResponse?: {
    AssumeRoleWithWebIdentityResult?: {
      Credentials?: StsCredentials;
    };
  };
}

interface StsErrorResponse {
  Error?: { Code?: string; Message?: string };
}

interface GetAwsFederatedCredentialsParams {
  opts: AwsIdentityFederationGetTokenOpts;
  connectorId: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  workloadIdentity?: WorkloadIdentityService;
  logger: Logger;
  configurationUtilities: ActionsConfigurationUtilities;
}

/** The session name STS records in CloudTrail: the connector id, trimmed to what STS allows. */
export const buildRoleSessionName = (connectorId: string): string =>
  `kibana-${connectorId}`.replace(/[^\w+=,.@-]/g, '-').slice(0, MAX_ROLE_SESSION_NAME_LENGTH);

const toIsoExpiration = (expiration: number | string | undefined): string | undefined => {
  if (typeof expiration === 'number') {
    return new Date(expiration * 1000).toISOString();
  }
  if (typeof expiration === 'string' && !Number.isNaN(Date.parse(expiration))) {
    return new Date(expiration).toISOString();
  }
  return undefined;
};

const parseCachedCredentials = (serialized: string): AwsFederatedCredentials | undefined => {
  try {
    const parsed = JSON.parse(serialized) as Partial<AwsFederatedCredentials>;
    if (
      typeof parsed.accessKeyId === 'string' &&
      typeof parsed.secretAccessKey === 'string' &&
      typeof parsed.sessionToken === 'string' &&
      typeof parsed.expiration === 'string'
    ) {
      return parsed as AwsFederatedCredentials;
    }
  } catch (error) {
    // fall through: a corrupt cache entry is simply replaced
  }
  return undefined;
};

/**
 * Exchanges the Elastic workload identity token for temporary credentials of the connector's
 * IAM role (STS `AssumeRoleWithWebIdentity`), caching them in the connector token store so
 * every execution within the hour reuses one STS call. Returns the credentials serialized,
 * since the auth framework transports tokens as strings.
 */
export const getAwsFederatedCredentials = async ({
  opts,
  connectorId,
  connectorTokenClient,
  workloadIdentity,
  logger,
  configurationUtilities,
}: GetAwsFederatedCredentialsParams): Promise<string> => {
  if (!workloadIdentity) {
    throw new Error(
      'AWS identity federation is not available: this Kibana has no workload identity issuer configured.'
    );
  }

  const cached = await readCachedCredentials({ connectorId, connectorTokenClient, logger });
  if (cached) {
    return JSON.stringify(cached);
  }

  const { token } = await workloadIdentity.getToken(AWS_STS_AUDIENCE);
  const credentials = await assumeRoleWithWebIdentity({
    token,
    roleArn: opts.roleArn,
    externalId: opts.externalId,
    roleSessionName: buildRoleSessionName(connectorId),
    logger,
    configurationUtilities,
  });

  const serialized = JSON.stringify(credentials);
  await writeCachedCredentials({
    connectorId,
    connectorTokenClient,
    credentials,
    serialized,
    logger,
  });
  return serialized;
};

const readCachedCredentials = async ({
  connectorId,
  connectorTokenClient,
  logger,
}: Pick<
  GetAwsFederatedCredentialsParams,
  'connectorId' | 'connectorTokenClient' | 'logger'
>): Promise<AwsFederatedCredentials | undefined> => {
  if (!connectorTokenClient) {
    return undefined;
  }
  const { connectorToken, hasErrors } = await connectorTokenClient.get({
    connectorId,
    tokenType: AWS_STS_TOKEN_TYPE,
  });
  if (hasErrors || !connectorToken) {
    return undefined;
  }
  const expiresAt = connectorToken.expiresAt ? Date.parse(connectorToken.expiresAt) : NaN;
  if (Number.isNaN(expiresAt) || expiresAt - REFRESH_BEFORE_EXPIRY_MS <= Date.now()) {
    return undefined;
  }
  const credentials = parseCachedCredentials(connectorToken.token);
  if (!credentials) {
    logger.debug(
      `[AWS identity federation] ignoring unreadable cached credentials for connector ${connectorId}`
    );
  }
  return credentials;
};

const writeCachedCredentials = async ({
  connectorId,
  connectorTokenClient,
  credentials,
  serialized,
  logger,
}: Pick<GetAwsFederatedCredentialsParams, 'connectorId' | 'connectorTokenClient' | 'logger'> & {
  credentials: AwsFederatedCredentials;
  serialized: string;
}): Promise<void> => {
  if (!connectorTokenClient) {
    return;
  }
  const expiresAtMillis = new Date(credentials.expiration).toISOString();
  try {
    const { connectorToken } = await connectorTokenClient.get({
      connectorId,
      tokenType: AWS_STS_TOKEN_TYPE,
    });
    if (connectorToken?.id) {
      await connectorTokenClient.update({
        id: connectorToken.id,
        token: serialized,
        expiresAtMillis,
        tokenType: AWS_STS_TOKEN_TYPE,
      });
    } else {
      await connectorTokenClient.create({
        connectorId,
        token: serialized,
        expiresAtMillis,
        tokenType: AWS_STS_TOKEN_TYPE,
      });
    }
  } catch (error) {
    // The credentials are still valid for this execution; only the cross-execution cache is lost.
    logger.warn(
      `[AWS identity federation] unable to cache credentials for connector ${connectorId}: ${
        (error as Error).message
      }`
    );
  }
};

interface AssumeRoleParams {
  token: string;
  roleArn: string;
  externalId?: string;
  roleSessionName: string;
  logger: Logger;
  configurationUtilities: ActionsConfigurationUtilities;
}

/** `AssumeRoleWithWebIdentity` needs no AWS signature, so a plain form POST through the Actions proxy settings suffices. */
const assumeRoleWithWebIdentity = async ({
  token,
  roleArn,
  externalId,
  roleSessionName,
  logger,
  configurationUtilities,
}: AssumeRoleParams): Promise<AwsFederatedCredentials> => {
  configurationUtilities.ensureUriAllowed(STS_ENDPOINT);
  const form = new URLSearchParams({
    Action: 'AssumeRoleWithWebIdentity',
    Version: STS_API_VERSION,
    RoleArn: roleArn,
    RoleSessionName: roleSessionName,
    WebIdentityToken: token,
  });
  if (externalId) {
    form.set('ExternalId', externalId);
  }
  const { httpAgent, httpsAgent } = getCustomAgents(configurationUtilities, logger, STS_ENDPOINT);
  const startedAt = Date.now();
  try {
    const response = await axios.post<StsAssumeRoleWithWebIdentityResponse>(
      STS_ENDPOINT,
      form.toString(),
      {
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        timeout: STS_REQUEST_TIMEOUT_MS,
        httpAgent,
        httpsAgent,
        proxy: false,
      }
    );
    const stsCredentials =
      response.data?.AssumeRoleWithWebIdentityResponse?.AssumeRoleWithWebIdentityResult
        ?.Credentials;
    const expiration = toIsoExpiration(stsCredentials?.Expiration);
    if (
      !stsCredentials?.AccessKeyId ||
      !stsCredentials.SecretAccessKey ||
      !stsCredentials.SessionToken ||
      !expiration
    ) {
      throw new Error('AWS STS returned an incomplete credential set.');
    }
    logger.debug(
      `[AWS identity federation] assumed role ${roleArn} in ${Date.now() - startedAt}ms (session ${roleSessionName})`
    );
    return {
      accessKeyId: stsCredentials.AccessKeyId,
      secretAccessKey: stsCredentials.SecretAccessKey,
      sessionToken: stsCredentials.SessionToken,
      expiration,
    };
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      const body = error.response.data as StsErrorResponse | undefined;
      const code = body?.Error?.Code ?? `HTTP ${error.response.status}`;
      const message = body?.Error?.Message ?? error.message;
      throw new Error(`AWS STS rejected the identity federation request (${code}): ${message}`);
    }
    throw error;
  }
};
