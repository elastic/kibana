/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Agent as HttpAgent } from 'http';
import type { AgentOptions } from 'https';
import { Agent as HttpsAgent } from 'https';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { HttpsProxyAgentOptions } from 'https-proxy-agent';
import type { Logger } from '@kbn/logging';
import { getNodeSSLOptions, getSSLSettingsFromConfig } from './get_node_ssl_options';
import type { CustomHostSettings, ProxySettings, SSLSettings } from './types';

/**
 * Create http and https proxy agents with custom proxy /hosts/SSL settings from configurationUtilities
 */
interface GetCustomAgentsResponse {
  httpAgent: HttpAgent | undefined;
  httpsAgent: HttpsAgent | undefined;
}

export interface GetCustomAgentsOpts {
  customHostSettings?: CustomHostSettings;
  logger: Logger;
  proxySettings?: ProxySettings;
  sslOverrides?: SSLSettings;
  sslSettings: SSLSettings;
  url: string;
}

export interface ConnectionSettings {
  /** TLS options for the connection to the target host. */
  targetSSLOptions: AgentOptions;
  /** Set when the requests to the target host go through the proxy. */
  proxy?: {
    proxyUrl: URL;
    proxyHeaders?: Record<string, string>;
    proxySSLOptions: AgentOptions;
  };
}

class TargetSslHttpsProxyAgent extends HttpsProxyAgent<string> {
  constructor(
    proxyUrl: string | URL,
    proxyOpts: HttpsProxyAgentOptions<string>,
    private readonly targetSSLOptions: AgentOptions
  ) {
    super(proxyUrl, proxyOpts);
  }

  connect(
    req: Parameters<HttpsProxyAgent<string>['connect']>[0],
    opts: Parameters<HttpsProxyAgent<string>['connect']>[1]
  ) {
    // HttpsProxyAgent constructor options configure the proxy connection. Target TLS
    // options must be merged into the CONNECT-upgraded request options instead.
    return super.connect(req, { ...opts, ...this.targetSSLOptions });
  }
}

/**
 * Resolves the target SSL options and, unless the target host bypasses it, the proxy for a URL.
 */
export function getConnectionSettings(opts: GetCustomAgentsOpts): ConnectionSettings {
  const {
    customHostSettings,
    logger,
    proxySettings,
    sslOverrides,
    sslSettings: generalSSLSettings,
    url,
  } = opts;

  // the default for rejectUnauthorized is the global setting, which can
  // be overridden (below) with a custom host setting
  const targetSSLOptions: AgentOptions = getNodeSSLOptions(
    logger,
    sslOverrides?.verificationMode ?? generalSSLSettings.verificationMode,
    sslOverrides
  );

  // update the target SSL options if configured
  const sslSettings = customHostSettings?.ssl;
  if (sslSettings) {
    logger.debug(`Creating customized connection settings for: ${url}`);

    if (sslSettings.certificateAuthoritiesData) {
      targetSSLOptions.ca = sslSettings.certificateAuthoritiesData;
    }

    const sslSettingsFromConfig = getSSLSettingsFromConfig(sslSettings.verificationMode);
    // see: src/core/server/elasticsearch/legacy/elasticsearch_client_config.ts
    // This is where the global rejectUnauthorized is overridden by a custom host
    const customHostNodeSSLOptions = getNodeSSLOptions(
      logger,
      sslSettingsFromConfig.verificationMode,
      sslOverrides
    );
    if (customHostNodeSSLOptions.rejectUnauthorized !== undefined) {
      targetSSLOptions.rejectUnauthorized = customHostNodeSSLOptions.rejectUnauthorized;
    }
  }

  // if there weren't any proxy settings, return the currently calculated settings
  if (!proxySettings) {
    return { targetSSLOptions };
  }

  // there is a proxy in use, but it's possible we won't use it via custom host
  // proxyOnlyHosts and proxyBypassHosts
  let targetUrl: URL;
  try {
    targetUrl = new URL(url);
  } catch (err) {
    logger.warn(`error determining proxy state for invalid url "${url}", using default agents`);
    return { targetSSLOptions };
  }

  // filter out hostnames in the proxy bypass or only lists
  const { hostname } = targetUrl;

  if (proxySettings.proxyBypassHosts) {
    if (proxySettings.proxyBypassHosts.has(hostname)) {
      return { targetSSLOptions };
    }
  }

  if (proxySettings.proxyOnlyHosts) {
    if (!proxySettings.proxyOnlyHosts.has(hostname)) {
      return { targetSSLOptions };
    }
  }

  let proxyUrl: URL;
  try {
    proxyUrl = new URL(proxySettings.proxyUrl);
  } catch (err) {
    logger.warn(`Invalid proxy URL. Ignoring proxy settings.`);
    return { targetSSLOptions };
  }

  // Avoid logging the full proxy URL in the logs, it may contain sensitive information
  logger.debug(`Creating proxy agents for proxy: ${proxyUrl.hostname}:${proxyUrl.port}`);

  return {
    targetSSLOptions,
    proxy: {
      proxyUrl,
      proxyHeaders: proxySettings.proxyHeaders,
      proxySSLOptions: getNodeSSLOptions(
        logger,
        proxySettings.proxySSLSettings.verificationMode,
        sslOverrides
      ),
    },
  };
}

export function getCustomAgents(opts: GetCustomAgentsOpts): GetCustomAgentsResponse {
  const { targetSSLOptions, proxy } = getConnectionSettings(opts);

  if (!proxy) {
    return { httpAgent: undefined, httpsAgent: new HttpsAgent(targetSSLOptions) };
  }

  const { proxyUrl, proxyHeaders, proxySSLOptions } = proxy;
  // At this point, we are going to use a proxy, so we need new agents.
  // We will though, copy over the calculated ssl options from above, into
  // the https agent.
  const httpAgent = new HttpProxyAgent(proxyUrl.href);
  const httpsAgent = new TargetSslHttpsProxyAgent(
    proxyUrl.href,
    {
      host: proxyUrl.hostname,
      port: Number(proxyUrl.port),
      protocol: proxyUrl.protocol,
      headers: proxyHeaders,
      ...(proxyUrl.username &&
        proxyUrl.password && { username: proxyUrl.username, password: proxyUrl.password }),
      // do not fail on invalid certs if value is false
      ...proxySSLOptions,
    },
    targetSSLOptions
  );

  httpsAgent.options = {
    ...httpsAgent.options,
    ...targetSSLOptions,
  };

  return { httpAgent, httpsAgent };
}
