/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { AxiosInstance } from 'axios';
import { getCustomAgents } from '@kbn/actions-utils';
import type { Logger } from '@kbn/logging';
import type { SecretProviderNetworkSettings } from './network_settings';
import { SecretProviderRequestError } from './provider_definition';

/** Creates the client a secret provider sends its requests with, which follows the network settings of secret providers. */
export const createSecretProviderHttpClient = ({
  networkSettings: {
    proxySettings,
    sslSettings,
    timeoutInMs,
    maxResponseContentLengthInBytes,
    getCustomHostSettings,
    ensureUriAllowed,
  },
  logger,
}: {
  networkSettings: SecretProviderNetworkSettings;
  logger: Logger;
}): AxiosInstance => {
  const http = axios.create({
    // The proxy comes from the settings of secret providers only, never from the environment of Kibana.
    proxy: false,
    // A redirect would send the request, with its credentials, to a host the provider did not choose.
    maxRedirects: 0,
    timeout: timeoutInMs,
    maxContentLength: maxResponseContentLengthInBytes,
  });

  // Whether a request is allowed, goes through the proxy and has TLS settings of its own depends
  // on its host, so all three are decided for each request.
  http.interceptors.request.use((request) => {
    const url = http.getUri(request);
    try {
      ensureUriAllowed(url);
    } catch (error) {
      // Reported as the answer of the request: the message tells the operator which setting refuses the host.
      throw new SecretProviderRequestError(error instanceof Error ? error.message : String(error));
    }

    const { httpAgent, httpsAgent } = getCustomAgents({
      customHostSettings: getCustomHostSettings(url),
      logger,
      proxySettings,
      sslSettings,
      url,
    });

    request.httpAgent = httpAgent;
    request.httpsAgent = httpsAgent;

    return request;
  });

  return http;
};

/** Returns a new client for one operation of one provider, which may add to it what signs its requests. */
export type CreateSecretProviderHttpClient = () => AxiosInstance;
