/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getProxyForUrl } from 'proxy-from-env';
import { Agent, ProxyAgent, type Dispatcher } from 'undici';

/**
 * A dispatcher that sends each request through the proxy that axios used for it, or directly. axios read
 * `<scheme>_proxy`, then `all_proxy`, skipped the hosts in `no_proxy`, and chose again on each redirect.
 * Native fetch ignores these variables and reuses one dispatcher for all redirects, so the proxy is chosen here,
 * for each dispatched origin. `proxy-from-env` applies the axios rules. An invalid proxy URL fails the request,
 * as it did with axios.
 */
class EnvProxyAgent extends Agent {
  readonly #proxyAgents = new Map<string, ProxyAgent>();

  public getProxyAgent(url: URL): ProxyAgent | undefined {
    const proxy = getProxyForUrl(url.href);
    if (!proxy) {
      return undefined;
    }

    let agent = this.#proxyAgents.get(proxy);
    if (!agent) {
      agent = new ProxyAgent(proxy);
      this.#proxyAgents.set(proxy, agent);
    }
    return agent;
  }

  public dispatch(
    options: Dispatcher.DispatchOptions,
    handler: Dispatcher.DispatchHandler
  ): boolean {
    // The proxy depends on the scheme, host, and port only. A path such as `//downloads/x` must not change the host.
    const proxyAgent = options.origin ? this.getProxyAgent(new URL(options.origin)) : undefined;
    return proxyAgent ? proxyAgent.dispatch(options, handler) : super.dispatch(options, handler);
  }
}

export const envProxyDispatcher = new EnvProxyAgent();
