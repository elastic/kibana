/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AxiosError,
  AxiosHeaderValue,
  AxiosInstance,
  InternalAxiosRequestConfig,
} from 'axios';
import axios from 'axios';
import type { Logger } from '@kbn/core/server';
import { getAuthModeForAuthTypeId } from '@kbn/connector-specs';
import type {
  AuthMode,
  AuthContext,
  CredentialAccessor,
  GetTokenOpts,
  NormalizedAuthType,
} from '@kbn/connector-specs';
import { isDeclaredTokenUrl } from '@kbn/connector-specs';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { ActionInfo } from './action_executor';
import type { AuthTypeRegistry } from '../auth_types';
import { getCustomAgents } from './get_custom_agents';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { AllowlistDeniedError } from './single_file_connectors/connector_network_errors';
import type { ConnectorTokenClientContract } from '../types';
import { getBeforeRedirectFn } from './before_redirect';
import { getAxiosAuthStrategy } from './axios_auth_strategies';
import { recordConnectorAuth } from './connector_metrics';
import type { AuthStrategyDeps, AxiosAuthStrategy } from './axios_auth_strategies';
import {
  AUTH_SESSION_TOKEN_TYPE,
  createSessionCache,
} from './single_file_connectors/create_session_cache';

export type ConnectorInfo = Omit<ActionInfo, 'rawAction'>;

export const buildUserAgent = (cloud?: CloudSetup): string => {
  const parts = [`axios/${axios.VERSION}`];

  const projectId = cloud?.serverless?.projectId;
  const deploymentId = cloud?.deploymentId;
  if (projectId) {
    parts.push(`elastic (project:${projectId})`);
  } else if (deploymentId) {
    parts.push(`elastic (deployment:${deploymentId})`);
  }

  return parts.join(' ');
};

interface GetAxiosInstanceOpts {
  authTypeRegistry: AuthTypeRegistry;
  cloud?: CloudSetup;
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}

type ValidatedSecrets = Record<string, unknown>;

/** `cloud` takes part only through its workload identity issuer client, which federated auth types exchange for credentials. */
type ConnectorAuthDeps = Pick<
  GetAxiosInstanceOpts,
  'authTypeRegistry' | 'cloud' | 'configurationUtilities' | 'logger'
>;

interface ConnectorAuthOpts {
  connectorId: string;
  connectorTypeId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  secrets: ValidatedSecrets;
  authMode?: AuthMode;
  profileUid?: string;
}

interface ResolvedConnectorAuth {
  authTypeId: string;
  authType: NormalizedAuthType;
  strategy: AxiosAuthStrategy;
  strategyDeps: AuthStrategyDeps;
  authCtx: AuthContext;
}

const getAuthTypeId = (secrets: ValidatedSecrets): string =>
  (secrets as { authType?: string }).authType || 'none';

/**
 * The single place a connector's auth is resolved. Both transports consume this, so token
 * acquisition and refresh cannot diverge between the axios path and a native client.
 */
const resolveConnectorAuth = (
  { authTypeRegistry, cloud, configurationUtilities, logger }: ConnectorAuthDeps,
  {
    connectorId,
    connectorTypeId,
    secrets,
    connectorTokenClient,
    authMode,
    profileUid,
  }: ConnectorAuthOpts
): ResolvedConnectorAuth => {
  const authTypeId = getAuthTypeId(secrets);
  // throws if auth type is not found
  const authType = authTypeRegistry.get(authTypeId);
  const strategy = getAxiosAuthStrategy(authTypeId);
  const strategyDeps = {
    connectorId,
    connectorTypeId,
    secrets,
    connectorTokenClient,
    logger,
    configurationUtilities,
    authMode,
    profileUid,
    workloadIdentity: cloud?.workloadIdentity,
  };
  const authCtx: AuthContext = {
    getCustomHostSettings: (url: string) => configurationUtilities.getCustomHostSettings(url),
    getToken: async (opts: GetTokenOpts) => {
      try {
        const token = await strategy.getToken(opts, strategyDeps);
        // A null token means none could be obtained (missing credentials or a failed refresh), so it is a failure.
        recordConnectorAuth({
          phase: 'token',
          authType: authTypeId,
          connectorType: connectorTypeId,
          ...(token === null ? { errorType: 'token_request_failed' as const } : {}),
        });
        return token;
      } catch (error) {
        recordConnectorAuth({
          phase: 'token',
          authType: authTypeId,
          connectorType: connectorTypeId,
          errorType: 'token_request_failed',
        });
        throw error;
      }
    },
    logger,
    proxySettings: configurationUtilities.getProxySettings(),
    sslSettings: configurationUtilities.getSSLSettings(),
    sessionCache:
      connectorId &&
      connectorTokenClient &&
      authMode !== 'per-user' &&
      getAuthModeForAuthTypeId(authTypeId) !== 'per-user'
        ? createSessionCache({
            connectorId,
            connectorTokenClient,
            logger,
            tokenType: AUTH_SESSION_TOKEN_TYPE,
          })
        : undefined,
  };

  return { authTypeId, authType, strategy, strategyDeps, authCtx };
};

const MAX_CONTENT_LENGTH_ERROR_MESSAGE = 'maxContentLength';

const SAFE_HEADER_NAMES = new Set([
  'content-length',
  'content-type',
  'transfer-encoding',
  'content-encoding',
  'x-decompressed-content-length',
]);

const pickSafeHeaders = (headers: unknown): Record<string, unknown> => {
  if (!headers || typeof headers !== 'object') {
    return {};
  }

  return Object.entries(headers as Record<string, unknown>).reduce<Record<string, unknown>>(
    (acc, [key, value]) => {
      if (SAFE_HEADER_NAMES.has(key.toLowerCase())) {
        acc[key] = value;
      }
      return acc;
    },
    {}
  );
};

const logMaxContentLengthError = ({
  connectorId,
  error,
  logger,
  maxContentLength,
}: {
  connectorId: string;
  error: unknown;
  logger: Logger;
  maxContentLength: number;
}) => {
  const errorMessage = error instanceof Error ? error.message : String(error);
  if (!errorMessage.includes(MAX_CONTENT_LENGTH_ERROR_MESSAGE)) {
    return;
  }

  const axiosError = error as AxiosError & {
    request?: {
      res?: {
        headers?: unknown;
      };
    };
  };

  logger.debug(
    `Actions Axios request exceeded maxContentLength: ${errorMessage}; metadata: ${JSON.stringify({
      connectorId,
      configuredMaxContentLength: maxContentLength,
      errorCode: axiosError.code,
      responseStatus: axiosError.response?.status,
      responseHeaders: pickSafeHeaders(axiosError.response?.headers),
      requestResponseHeaders: pickSafeHeaders(axiosError.request?.res?.headers),
    })}`
  );
};

export interface GetAxiosInstanceWithAuthFnOpts {
  additionalHeaders?: Record<string, AxiosHeaderValue>;
  connectorId: string;
  /** Only used to label auth metrics. */
  connectorTypeId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  secrets: ValidatedSecrets;
  signal?: AbortSignal;
  authMode?: AuthMode;
  profileUid?: string;
  maxContentLength?: number;
  /**
   * Fixed token URLs the connector's auth type requests through this client (`tokenRequests` with
   * `sentThroughClient`). POSTs to them skip the `allowedHosts` check, as the auth type's own
   * token requests in `configure` do.
   */
  declaredTokenUrls?: readonly string[];
}
export type GetAxiosInstanceWithAuthFn = (
  opts: GetAxiosInstanceWithAuthFnOpts
) => Promise<AxiosInstance>;

export class UnsupportedAuthProducerError extends Error {
  constructor(authTypeId: string) {
    super(
      `[Action][ExternalService] Auth type "${authTypeId}" does not support getAuthHeaders for native HTTP clients.`
    );
    this.name = 'UnsupportedAuthProducerError';
  }
}

export interface GetCredentialFnOpts {
  connectorId: string;
  /** Only used to label auth metrics. */
  connectorTypeId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  secrets: ValidatedSecrets;
  authMode?: AuthMode;
  profileUid?: string;
}

export type GetCredentialFn = (opts: GetCredentialFnOpts) => CredentialAccessor;

export const getCredentialWithAuth = ({
  authTypeRegistry,
  cloud,
  configurationUtilities,
  logger,
}: GetAxiosInstanceOpts): GetCredentialFn => {
  return ({
    connectorId,
    connectorTypeId,
    secrets,
    connectorTokenClient,
    authMode,
    profileUid,
  }: GetCredentialFnOpts): CredentialAccessor => {
    const { authType, authTypeId, authCtx } = resolveConnectorAuth(
      { authTypeRegistry, cloud, configurationUtilities, logger },
      { connectorId, connectorTypeId, secrets, connectorTokenClient, authMode, profileUid }
    );

    return {
      getAuthHeaders: async () => {
        if (!authType.getAuthHeaders) {
          throw new UnsupportedAuthProducerError(authTypeId);
        }
        return authType.getAuthHeaders(authCtx, secrets);
      },
    };
  };
};

const getChangedHeaderNames = (
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] => Object.keys(after).filter((name) => after[name] !== before[name]);

export const getAxiosInstanceWithAuth = ({
  authTypeRegistry,
  cloud,
  configurationUtilities,
  logger,
}: GetAxiosInstanceOpts): GetAxiosInstanceWithAuthFn => {
  return async ({
    additionalHeaders,
    connectorId,
    connectorTypeId,
    secrets,
    connectorTokenClient,
    signal,
    authMode,
    profileUid,
    maxContentLength: maxContentLengthOverride,
    declaredTokenUrls = [],
  }: GetAxiosInstanceWithAuthFnOpts) => {
    let authTypeId: string | undefined;
    try {
      // Assigned before resolution so the catch below can name the auth type even when the
      // registry lookup is what failed.
      authTypeId = getAuthTypeId(secrets);

      const { authType, strategy, strategyDeps, authCtx } = resolveConnectorAuth(
        { authTypeRegistry, cloud, configurationUtilities, logger },
        { connectorId, connectorTypeId, secrets, connectorTokenClient, authMode, profileUid }
      );

      const { maxContentLength, timeout: settingsTimeout } =
        configurationUtilities.getResponseSettings();

      // Filled once the auth type has set its headers; the redirect hook reads it on each redirect.
      const authHeaderNames: string[] = [];
      const axiosInstance = axios.create({
        maxContentLength: maxContentLengthOverride ?? maxContentLength,
        // should we allow a way for a connector type to specify a timeout override?
        timeout: settingsTimeout,
        beforeRedirect: getBeforeRedirectFn(
          configurationUtilities,
          logger,
          connectorTypeId,
          authHeaderNames
        ),
        signal,
      });
      const configuredMaxContentLength = maxContentLengthOverride ?? maxContentLength;

      axiosInstance.defaults.headers.common['User-Agent'] = buildUserAgent(cloud);

      // add any additional headers that should be included in every request
      if (additionalHeaders) {
        Object.keys(additionalHeaders).forEach((key) => {
          axiosInstance.defaults.headers.common[key] = additionalHeaders[key];
        });
      }

      // create a request interceptor to inject custom http/https agents based on the URL
      axiosInstance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
        if (config.url) {
          const { httpAgent, httpsAgent } = getCustomAgents(
            configurationUtilities,
            logger,
            config.url
          );

          // use httpAgent and httpsAgent and set axios proxy: false, to be able to handle fail on invalid certs
          config.httpAgent = httpAgent;
          config.httpsAgent = httpsAgent;
          config.proxy = false;
        }
        return config;
      });

      if (connectorTokenClient) {
        strategy.installResponseInterceptor(axiosInstance, strategyDeps);
      }

      // use the registered auth type to configure authentication for the axios instance
      const headersBeforeAuth = { ...axiosInstance.defaults.headers.common };
      const configuredAxiosInstance = await authType.configure(authCtx, axiosInstance, secrets);
      // Auth types such as api_key_header store secrets under configurable header names, which
      // may be on the cross-origin safe list, so those headers are always dropped on such redirects.
      authHeaderNames.push(
        ...getChangedHeaderNames(headersBeforeAuth, configuredAxiosInstance.defaults.headers.common)
      );
      configuredAxiosInstance.interceptors.response.use(undefined, (error: unknown) => {
        logMaxContentLengthError({
          connectorId,
          error,
          logger,
          maxContentLength: configuredMaxContentLength,
        });
        return Promise.reject(error);
      });

      // Registered after authType.configure so it survives SSL/PFX interceptor clearing.
      // Validates every initial request target (including relative URLs resolved against baseURL)
      // against the Actions allowedHosts policy before any network dispatch.
      // POSTs to declaredTokenUrls are exempt. Those are the token URLs an auth type requests through
      // this client in configure, before this check exists, such as GCP's; a handler that requests
      // them again, as GCP Cloud Functions does for ID tokens, then needs no allowedHosts entry
      // either. Token URLs requested through getToken aren't listed: it checks them itself.
      // Redirects from an exempt URL are still checked.
      configuredAxiosInstance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
        const resolvedUrl = configuredAxiosInstance.getUri(config);
        const isTokenRequest =
          config.method?.toLowerCase() === 'post' &&
          isDeclaredTokenUrl(declaredTokenUrls, resolvedUrl);
        if (!isTokenRequest) {
          try {
            configurationUtilities.ensureUriAllowed(resolvedUrl);
          } catch (err) {
            // Typed so the failure is classified as a denied egress rather than a bug in the
            // connector's own code, the same way `createConnectorNetworkSettings` types it.
            throw new AllowlistDeniedError(err instanceof Error ? err.message : String(err), {
              cause: err,
            });
          }
        }
        return config;
      });

      return configuredAxiosInstance;
    } catch (err) {
      logger.error(
        `Error getting configured axios instance configured for auth type "${
          authTypeId ?? 'unknown'
        }": ${err.message} `
      );
      throw err;
    }
  };
};
