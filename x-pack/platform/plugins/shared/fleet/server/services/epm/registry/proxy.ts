/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProxyAgent } from 'undici';

import { appContextService } from '../..';

export interface RegistryProxySettings {
  proxyUrl: string;
  proxyHeaders?: Record<string, string>;
  proxyRejectUnauthorizedCertificates?: boolean;
}

const proxyDispatchers = new Map<string, ProxyAgent>();

export function getRegistryProxyUrl(): string | undefined {
  const proxyUrl = appContextService.getConfig()?.registryProxyUrl;
  return proxyUrl;
}

/**
 * Returns a (cached) undici dispatcher that routes the registry requests through the proxy.
 */
export function getProxyDispatcher(options: RegistryProxySettings): ProxyAgent {
  const cacheKey = JSON.stringify(options);
  let dispatcher = proxyDispatchers.get(cacheKey);
  if (!dispatcher) {
    dispatcher = new ProxyAgent(getProxyDispatcherOptions(options));
    proxyDispatchers.set(cacheKey, dispatcher);
  }
  return dispatcher;
}

export function getProxyDispatcherOptions(options: RegistryProxySettings): ProxyAgent.Options {
  return {
    // undici reads the proxy credentials from the URL and sends them as Proxy-Authorization
    uri: options.proxyUrl,
    ...(options.proxyHeaders && { headers: options.proxyHeaders }),
    // forward plain HTTP requests to the proxy instead of tunneling them, HTTPS is always tunneled
    proxyTunnel: false,
    // do not fail on invalid certs if value is false
    proxyTls: { rejectUnauthorized: options.proxyRejectUnauthorizedCertificates },
  };
}
