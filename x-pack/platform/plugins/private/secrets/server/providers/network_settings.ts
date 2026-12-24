/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSSLSettingsFromConfig } from '@kbn/actions-utils';
import type { CustomHostSettings, ProxySettings, SSLSettings } from '@kbn/actions-utils';

/** How the requests of secret providers leave Kibana. */
export interface SecretProviderNetworkSettings {
  /** Absent when the requests connect directly. */
  readonly proxySettings?: ProxySettings;
  readonly sslSettings: SSLSettings;
  readonly timeoutInMs: number;
  readonly maxResponseContentLengthInBytes: number;
  /** Returns the TLS settings of the host of a URL when it has its own, such as a certificate authority. */
  getCustomHostSettings(url: string): CustomHostSettings | undefined;
  /** Throws, with a message for the operator, when Kibana may not connect to the host of a URL. */
  ensureUriAllowed(url: string): void;
}

/** Returns the network settings the requests of secret providers follow, read for each request. */
export type GetSecretProviderNetworkSettings = () => SecretProviderNetworkSettings;

/**
 * What the requests of secret providers follow when no plugin shares its network settings: a
 * direct connection to any host, with the certificate of the secret provider fully verified.
 */
export const DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS: SecretProviderNetworkSettings = {
  sslSettings: getSSLSettingsFromConfig('full'),
  timeoutInMs: 60_000,
  maxResponseContentLengthInBytes: 1024 * 1024,
  getCustomHostSettings: () => undefined,
  ensureUriAllowed: () => {},
};
