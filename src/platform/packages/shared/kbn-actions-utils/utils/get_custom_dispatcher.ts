/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Dispatcher } from 'undici';
import { Agent, ProxyAgent } from 'undici';
import type { GetCustomAgentsOpts } from './get_custom_agents';
import { getConnectionSettings } from './get_custom_agents';

/**
 * Returns the undici dispatcher for `fetch` requests to `url`, with the same proxy and SSL settings as
 * `getCustomAgents`, or undefined when a plain HTTP request needs no custom settings.
 */
export function getCustomDispatcher(opts: GetCustomAgentsOpts): Dispatcher | undefined {
  const { targetSSLOptions, proxy } = getConnectionSettings(opts);

  if (proxy) {
    const { proxyUrl, proxyHeaders, proxySSLOptions } = proxy;
    // undici reads the proxy credentials from the URL and sends them as Proxy-Authorization
    return new ProxyAgent({
      uri: proxyUrl.href,
      headers: proxyHeaders,
      // forward plain HTTP requests to the proxy instead of tunneling them, HTTPS is always tunneled
      proxyTunnel: false,
      proxyTls: proxySSLOptions,
      requestTls: targetSSLOptions,
    });
  }

  if (opts.url.startsWith('https:')) {
    return new Agent({ connect: targetSSLOptions });
  }
}
