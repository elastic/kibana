/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AxiosInstance, AxiosRequestConfig } from 'axios';
import { Parser } from 'xml2js';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import * as i18n from './translations';
import { signRequest } from './aws_credential_helpers';
import { sha256Hash } from './aws_crypto_helpers';
import { createAwsSigV4Interceptor } from './aws_sigv4_interceptor';
import type { AwsSigningRequestConfig } from './aws_sigv4_interceptor';

const DEFAULT_ROLE_SESSION_NAME = 'kibana-connector';

// IAM role ARN: partition, 12-digit account id, and a role name with an optional path. The AWS China
// partition (aws-cn) is left out: the DynamoDB endpoint the connector calls does not exist there.
const ROLE_ARN_PATTERN = /^arn:aws(-us-gov)?:iam::\d{12}:role\/[\w+=,.@/-]+$/;
// The Region comes from the request hostname and is used to build the STS hostname.
const REGION_PATTERN = /^[a-z][a-z0-9-]*-\d+$/;
// STS limits: RoleArn up to 2048 characters, ExternalId up to 1224, RoleSessionName up to 64.
const EXTERNAL_ID_PATTERN = /^[\w+=,.@:/-]*$/;
const ROLE_SESSION_NAME_PATTERN = /^[\w+=,.@-]*$/;

// ============================================================================
// Temporary credential cache
// ============================================================================

interface TempCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** Expiration time as epoch milliseconds */
  expiration: number;
}

/**
 * Module-level cache keyed by a digest of everything that identifies the credentials. The key covers
 * the secret access key too, so a connector that knows another connector's access key id and role ARN
 * but not its secret cannot reuse that connector's temporary credentials.
 */
const credentialCache = new Map<string, TempCredentials>();

/** AssumeRole calls in flight, keyed like the cache, so a burst of requests makes one STS call. */
const pendingRefreshes = new Map<string, Promise<TempCredentials>>();

/** Bounds memory when many connectors are created and deleted over the life of the process. */
const MAX_CACHED_CREDENTIALS = 100;

/** Refresh credentials this many ms before they expire to avoid races */
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes

const getCacheKey = (
  region: string,
  accessKeyId: string,
  secretAccessKey: string,
  roleArn: string,
  roleSessionName: string,
  externalId?: string
): Promise<string> =>
  sha256Hash(
    JSON.stringify([
      region,
      accessKeyId,
      secretAccessKey,
      roleArn,
      roleSessionName,
      externalId ?? null,
    ])
  );

/** Drops expired entries, then the oldest ones, so the cache stays under its cap. */
const storeCredentials = (cacheKey: string, credentials: TempCredentials): void => {
  const now = Date.now();
  for (const [key, cached] of credentialCache) {
    if (cached.expiration <= now) {
      credentialCache.delete(key);
    }
  }
  credentialCache.delete(cacheKey);
  while (credentialCache.size >= MAX_CACHED_CREDENTIALS) {
    const oldest = credentialCache.keys().next().value;
    if (oldest === undefined) break;
    credentialCache.delete(oldest);
  }
  credentialCache.set(cacheKey, credentials);
};

/** Longest an AssumeRole call may take, however the Actions response timeout is configured. */
const STS_DEADLINE_MS = 30_000;

/**
 * Lets one caller stop waiting on a shared promise when its own signal aborts, without cancelling the
 * promise for the other callers.
 */
const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('The request was aborted'));
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    // Always attach handlers, so a later rejection of the shared promise is never unhandled.
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
};

/** Turns an STS failure into a message that names AssumeRole, not the service the caller wanted. */
const describeStsError = (error: unknown): string => {
  const { response } = error as { response?: { status?: number; data?: unknown } };
  const data = typeof response?.data === 'string' ? response.data : '';
  const code = /<Code>([^<]{1,100})<\/Code>/.exec(data)?.[1];
  const message = /<Message>([^<]{1,500})<\/Message>/.exec(data)?.[1];
  if (code) {
    return `AWS STS AssumeRole failed [${code}]: ${message ?? 'no message returned'}`;
  }
  const reason = response?.status
    ? `HTTP ${response.status}`
    : error instanceof Error
      ? error.message
      : 'unknown error';
  return `AWS STS AssumeRole failed: ${reason}`;
};

// ============================================================================
// STS AssumeRole helper
// ============================================================================

/**
 * Call AWS STS AssumeRole and return temporary credentials.
 * Uses the regional STS endpoint, because tokens from the global endpoint are not accepted in Regions
 * that are not enabled by default, and the global endpoint cannot assume GovCloud roles.
 */
async function callAssumeRole(
  httpClient: AxiosInstance,
  region: string,
  accessKeyId: string,
  secretAccessKey: string,
  roleArn: string,
  roleSessionName: string,
  externalId?: string
): Promise<TempCredentials> {
  if (!REGION_PATTERN.test(region)) {
    throw new Error(`AWS STS AssumeRole failed: "${region}" is not a valid AWS Region`);
  }
  const host = `sts.${region}.amazonaws.com`;
  const method = 'POST';
  const path = '/';

  const bodyParts = [
    'Action=AssumeRole',
    `RoleArn=${encodeURIComponent(roleArn)}`,
    `RoleSessionName=${encodeURIComponent(roleSessionName)}`,
    'Version=2011-06-15',
  ];
  if (externalId) {
    bodyParts.push(`ExternalId=${encodeURIComponent(externalId)}`);
  }
  const body = bodyParts.join('&');

  const existingHeaders: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
  };

  const sigHeaders = await signRequest(
    method,
    host,
    path,
    {}, // no query params
    accessKeyId,
    secretAccessKey,
    region,
    'sts',
    existingHeaders,
    body
    // no sessionToken — base credentials are long-lived
  );

  let response;
  // The refresh is shared, so it gets a deadline of its own: the inherited timeout can be disabled
  // (`xpack.actions.responseTimeout: 0`) and only covers an idle socket.
  const deadline = new AbortController();
  const deadlineTimer = setTimeout(() => deadline.abort(), STS_DEADLINE_MS);
  const requestConfig: AxiosRequestConfig & AwsSigningRequestConfig = {
    headers: {
      ...sigHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    // The signed request carries the long-lived access key; never follow it to another host.
    maxRedirects: 0,
    // Replaces the per-execution signal on the instance, so one caller disconnecting does not
    // cancel the refresh the other callers share.
    signal: deadline.signal,
    // Signed above with the base credentials; the SigV4 interceptor would sign it with the
    // temporary ones it is waiting for.
    awsSkipSigning: true,
  };
  try {
    response = await httpClient.post(`https://${host}/`, body, requestConfig);
  } catch (error: unknown) {
    if (deadline.signal.aborted) {
      throw new Error(
        `AWS STS AssumeRole failed: no response within ${STS_DEADLINE_MS / 1000} seconds`
      );
    }
    throw new Error(describeStsError(error));
  } finally {
    clearTimeout(deadlineTimer);
  }

  const parser = new Parser({ explicitArray: false, ignoreAttrs: true });
  const parsed = (await parser.parseStringPromise(response.data as string)) as {
    AssumeRoleResponse?: {
      AssumeRoleResult?: {
        Credentials?: {
          AccessKeyId: string;
          SecretAccessKey: string;
          SessionToken: string;
          Expiration: string;
        };
      };
    };
  } | null;
  const credentials = parsed?.AssumeRoleResponse?.AssumeRoleResult?.Credentials;
  if (!credentials) {
    throw new Error('AWS STS AssumeRole returned an unexpected response');
  }

  return {
    accessKeyId: credentials.AccessKeyId,
    secretAccessKey: credentials.SecretAccessKey,
    sessionToken: credentials.SessionToken,
    expiration: new Date(credentials.Expiration).getTime(),
  };
}

/**
 * Return cached temporary credentials, refreshing via AssumeRole if expired or near expiry.
 */
async function getTemporaryCredentials(
  httpClient: AxiosInstance,
  region: string,
  accessKeyId: string,
  secretAccessKey: string,
  roleArn: string,
  roleSessionName: string,
  externalId?: string,
  signal?: AbortSignal
): Promise<TempCredentials> {
  const cacheKey = await getCacheKey(
    region,
    accessKeyId,
    secretAccessKey,
    roleArn,
    roleSessionName,
    externalId
  );
  const cached = credentialCache.get(cacheKey);

  if (cached && cached.expiration - Date.now() > REFRESH_BUFFER_MS) {
    return cached;
  }

  // Concurrent requests on a cold or expiring entry share one AssumeRole call.
  const pending = pendingRefreshes.get(cacheKey);
  if (pending) {
    return abortable(pending, signal);
  }

  const refresh = callAssumeRole(
    httpClient,
    region,
    accessKeyId,
    secretAccessKey,
    roleArn,
    roleSessionName,
    externalId
  )
    .then((creds) => {
      storeCredentials(cacheKey, creds);
      return creds;
    })
    .finally(() => {
      pendingRefreshes.delete(cacheKey);
    });
  pendingRefreshes.set(cacheKey, refresh);
  return abortable(refresh, signal);
}

// ============================================================================
// Auth Type Definition
// ============================================================================

const authSchema = lazySchema(() =>
  z
    .object({
      // IAM access key IDs are 16 to 128 characters; secret access keys are 40.
      accessKeyId: z
        .string()
        .min(1, { message: i18n.AWS_ACCESS_KEY_ID_REQUIRED_MESSAGE })
        .max(128)
        .meta({ sensitive: true, label: i18n.AWS_ACCESS_KEY_ID_LABEL }),
      secretAccessKey: z
        .string()
        .min(1, { message: i18n.AWS_SECRET_ACCESS_KEY_REQUIRED_MESSAGE })
        .max(256)
        .meta({ sensitive: true, label: i18n.AWS_SECRET_ACCESS_KEY_LABEL }),
      roleArn: z
        .string()
        .min(1, { message: i18n.AWS_IAM_ROLE_ARN_REQUIRED_MESSAGE })
        .max(2048)
        .regex(ROLE_ARN_PATTERN, { message: i18n.AWS_IAM_ROLE_ARN_INVALID_MESSAGE })
        .describe(
          'The ARN of the IAM role to assume. Example: arn:aws:iam::123456789012:role/MyRole'
        )
        .meta({ label: i18n.AWS_IAM_ROLE_ARN_LABEL }),
      externalId: z
        .string()
        .max(1224)
        .regex(EXTERNAL_ID_PATTERN, { message: i18n.AWS_IAM_ROLE_EXTERNAL_ID_INVALID_MESSAGE })
        .optional()
        .describe(
          'Optional external ID for cross-account role assumption. Required when the role trust policy specifies a sts:ExternalId condition.'
        )
        .meta({ label: i18n.AWS_IAM_ROLE_EXTERNAL_ID_LABEL }),
      roleSessionName: z
        .string()
        .max(64)
        .regex(ROLE_SESSION_NAME_PATTERN, {
          message: i18n.AWS_IAM_ROLE_SESSION_NAME_INVALID_MESSAGE,
        })
        .optional()
        .default(DEFAULT_ROLE_SESSION_NAME)
        .describe('A name for the assumed-role session. Appears in CloudTrail logs.')
        .meta({ label: i18n.AWS_IAM_ROLE_SESSION_NAME_LABEL }),
    })
    .meta({ label: i18n.AWS_IAM_ROLE_LABEL })
);

type AuthSchemaType = z.infer<typeof authSchema>;

/**
 * AWS IAM Role Authentication (STS AssumeRole + SigV4)
 *
 * Assumes the specified IAM role via AWS STS and signs every outgoing request
 * to *.amazonaws.com using the resulting temporary credentials (SigV4 +
 * X-Amz-Security-Token). The STS call goes to the regional endpoint of the Region being
 * requested. Temporary credentials are cached in memory per Region and refreshed
 * automatically 5 minutes before expiry.
 *
 * Use for: connectors that require cross-account access or role-based permissions
 * rather than long-lived IAM user credentials.
 */
export const AwsIamRoleAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'aws_iam_role',
  schema: authSchema,
  configure: async (
    _: AuthContext,
    axiosInstance: AxiosInstance,
    secret: AuthSchemaType
  ): Promise<AxiosInstance> => {
    const { accessKeyId, secretAccessKey, roleArn, externalId } = secret;
    // A blank session name from the form falls back to the default rather than failing in STS.
    const roleSessionName = secret.roleSessionName || DEFAULT_ROLE_SESSION_NAME;

    // AssumeRole goes through the same instance as the connector's own requests, so it gets the
    // proxy, TLS and allowed-hosts handling the platform applies to them. It is flagged
    // `awsSkipSigning` because it is signed with the base credentials, and the interceptor
    // below would otherwise wait on the temporary credentials this very call produces.
    // Concurrent executions share one AssumeRole call, so it runs on a signal of its own and
    // each caller stops waiting on its own signal instead.
    axiosInstance.interceptors.request.use(
      createAwsSigV4Interceptor(({ region, signal }) =>
        getTemporaryCredentials(
          axiosInstance,
          region,
          accessKeyId,
          secretAccessKey,
          roleArn,
          roleSessionName,
          externalId,
          signal
        )
      )
    );

    return axiosInstance;
  },
};
