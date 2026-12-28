/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { AxiosInstance } from 'axios';
import { getCustomAgents } from '@kbn/actions-utils';
import type { KibanaRequest } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { SecretProviderNetworkSettings } from './network_settings';

/**
 * Thrown when a request to a secret manager stops because the caller it was sent for
 * disconnected. It is not a `SecretProviderRequestError`: the secret manager did not fail.
 */
export class SecretProviderRequestCanceledError extends Error {
  constructor() {
    super('The request to the secret provider was canceled because the caller disconnected');
    this.name = 'SecretProviderRequestCanceledError';
  }
}

/** Creates the client a secret provider sends its requests with, which follows the network settings of secret providers. */
export const createSecretProviderHttpClient = ({
  networkSettings: { proxySettings, sslSettings, timeoutInMs, maxResponseContentLengthInBytes },
  logger,
  kibanaRequest,
}: {
  networkSettings: SecretProviderNetworkSettings;
  logger: Logger;
  /** The request the client works for. When its caller disconnects, the requests of the client stop. */
  kibanaRequest?: Pick<KibanaRequest, 'events'>;
}): AxiosInstance => {
  const abortController = new AbortController();
  // Nobody is left to read the answer, so the secret manager is not kept waiting for the timeout.
  kibanaRequest?.events.aborted$.subscribe(() => abortController.abort());

  const http = axios.create({
    signal: abortController.signal,
    // The proxy comes from the settings of secret providers only, never from the environment of Kibana.
    proxy: false,
    // A redirect would send the request, with its credentials, to a host the provider did not choose.
    maxRedirects: 0,
    timeout: timeoutInMs,
    maxContentLength: maxResponseContentLengthInBytes,
  });

  // Whether a request goes through the proxy depends on its host, so the agents are chosen for each request.
  http.interceptors.request.use((request) => {
    const { httpAgent, httpsAgent } = getCustomAgents({
      logger,
      proxySettings,
      sslSettings,
      url: http.getUri(request),
    });

    request.httpAgent = httpAgent;
    request.httpsAgent = httpsAgent;

    return request;
  });

  // A provider reports a request that got no response as a secret manager that cannot be reached,
  // which a request stopped by the caller is not.
  http.interceptors.response.use(undefined, (error: unknown) => {
    throw axios.isCancel(error) ? new SecretProviderRequestCanceledError() : error;
  });

  return http;
};

/** Returns a new client for one operation of one provider, which may add to it what signs its requests. */
export type CreateSecretProviderHttpClient = () => AxiosInstance;
