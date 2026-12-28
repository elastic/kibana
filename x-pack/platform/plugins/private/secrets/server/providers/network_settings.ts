/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSSLSettingsFromConfig } from '@kbn/actions-utils';
import type { ProxySettings, SSLSettings } from '@kbn/actions-utils';
import type { SecretProvidersConfig } from '../config';

/** How the requests of secret providers leave Kibana. */
export interface SecretProviderNetworkSettings {
  /** Absent when the requests connect directly. */
  readonly proxySettings?: ProxySettings;
  readonly sslSettings: SSLSettings;
  readonly timeoutInMs: number;
  readonly maxResponseContentLengthInBytes: number;
}

// `URL#hostname` is always lowercased, so host lists are lowercased to match it.
const toHostSet = (hosts: readonly string[] | undefined): Set<string> | undefined =>
  hosts && new Set(hosts.map((host) => host.toLowerCase()));

const getProxySettings = ({
  proxyUrl,
  proxyHeaders,
  proxyBypassHosts,
  proxyOnlyHosts,
  ssl: { proxyVerificationMode },
}: SecretProvidersConfig): ProxySettings | undefined => {
  if (!proxyUrl) {
    return undefined;
  }

  return {
    proxyUrl,
    proxyHeaders,
    proxyBypassHosts: toHostSet(proxyBypassHosts),
    proxyOnlyHosts: toHostSet(proxyOnlyHosts),
    proxySSLSettings: getSSLSettingsFromConfig(proxyVerificationMode),
  };
};

/** Turns the `xpack.secrets.providers` settings into the rules the requests of secret providers follow. */
export const getSecretProviderNetworkSettings = (
  config: SecretProvidersConfig
): SecretProviderNetworkSettings => {
  const {
    ssl: { verificationMode },
    responseTimeout,
    maxResponseContentLength,
  } = config;

  return {
    proxySettings: getProxySettings(config),
    sslSettings: getSSLSettingsFromConfig(verificationMode),
    timeoutInMs: responseTimeout.asMilliseconds(),
    maxResponseContentLengthInBytes: maxResponseContentLength.getValueInBytes(),
  };
};
