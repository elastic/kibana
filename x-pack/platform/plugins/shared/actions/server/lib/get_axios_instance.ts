/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosHeaderValue, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import axios from 'axios';
import type { Logger } from '@kbn/core/server';
import type { AuthMode, GetTokenOpts } from '@kbn/connector-specs';
import type { ActionInfo } from './action_executor';
import type { AuthTypeRegistry } from '../auth_types';
import { getCustomAgents } from './get_custom_agents';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { ConnectorTokenClientContract } from '../types';
import { getBeforeRedirectFn } from './before_redirect';
import { getAxiosAuthStrategy } from './axios_auth_strategies';

export type ConnectorInfo = Omit<ActionInfo, 'rawAction'>;

interface GetAxiosInstanceOpts {
  authTypeRegistry: AuthTypeRegistry;
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}

type ValidatedSecrets = Record<string, unknown>;

export interface GetAxiosInstanceWithAuthFnOpts {
  additionalHeaders?: Record<string, AxiosHeaderValue>;
  connectorId: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  secrets: ValidatedSecrets;
  signal?: AbortSignal;
  authMode?: AuthMode;
  profileUid?: string;
}
export type GetAxiosInstanceWithAuthFn = (
  opts: GetAxiosInstanceWithAuthFnOpts
) => Promise<AxiosInstance>;
const getChangedHeaderNames = (
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] => Object.keys(after).filter((name) => after[name] !== before[name]);

export const getAxiosInstanceWithAuth = ({
  authTypeRegistry,
  configurationUtilities,
  logger,
}: GetAxiosInstanceOpts): GetAxiosInstanceWithAuthFn => {
  return async ({
    additionalHeaders,
    connectorId,
    secrets,
    connectorTokenClient,
    signal,
    authMode,
    profileUid,
  }: GetAxiosInstanceWithAuthFnOpts) => {
    let authTypeId: string | undefined;
    try {
      authTypeId = (secrets as { authType?: string }).authType || 'none';

      // throws if auth type is not found
      const authType = authTypeRegistry.get(authTypeId);

      const { maxContentLength, timeout: settingsTimeout } =
        configurationUtilities.getResponseSettings();

      // Filled once the auth type has set its headers; the redirect hook reads it on each redirect.
      const authHeaderNames: string[] = [];
      const axiosInstance = axios.create({
        maxContentLength,
        // should we allow a way for a connector type to specify a timeout override?
        timeout: settingsTimeout,
        beforeRedirect: getBeforeRedirectFn(
          configurationUtilities,
          logger,
          undefined,
          authHeaderNames
        ),
        signal,
      });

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

      const strategy = getAxiosAuthStrategy(authTypeId);
      const strategyDeps = {
        connectorId,
        secrets,
        connectorTokenClient,
        logger,
        configurationUtilities,
        authMode,
        profileUid,
      };

      if (connectorTokenClient) {
        strategy.installResponseInterceptor(axiosInstance, strategyDeps);
      }

      const configureCtx = {
        getCustomHostSettings: (url: string) => configurationUtilities.getCustomHostSettings(url),
        getToken: (opts: GetTokenOpts) => strategy.getToken(opts, strategyDeps),
        logger,
        proxySettings: configurationUtilities.getProxySettings(),
        sslSettings: configurationUtilities.getSSLSettings(),
      };

      // use the registered auth type to configure authentication for the axios instance
      const headersBeforeAuth = { ...axiosInstance.defaults.headers.common };
      const configuredAxiosInstance = await authType.configure(
        configureCtx,
        axiosInstance,
        secrets
      );
      // Auth types such as api_key_header store secrets under configurable header names, which
      // may be on the cross-origin safe list, so those headers are always dropped on such redirects.
      authHeaderNames.push(
        ...getChangedHeaderNames(headersBeforeAuth, configuredAxiosInstance.defaults.headers.common)
      );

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
