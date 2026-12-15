/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { HttpsProxyAgentOptions } from 'https-proxy-agent';

import { appContextService } from '../..';

export interface RegistryProxySettings {
  proxyUrl: string;
  proxyHeaders?: Record<string, string>;
  proxyRejectUnauthorizedCertificates?: boolean;
}

type ProxyAgent = HttpsProxyAgent<string> | HttpProxyAgent<string>;
type GetProxyAgentParams = RegistryProxySettings & { targetUrl: string };

export function getRegistryProxyUrl(targetUrl?: string): string | undefined {
  const proxyUrl = appContextService.getConfig()?.registryProxyUrl;
  if (proxyUrl) {
    return proxyUrl;
  }
  // THROWAWAY: without an explicit `xpack.fleet.registryProxyUrl`, honor the standard proxy
  // environment variables (set by the CI egress proxy hook).
  return targetUrl ? getProxyUrlFromEnv(targetUrl) : undefined;
}

function isBypassedByNoProxy(target: URL, noProxy: string | undefined): boolean {
  const host = target.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return true;
  }
  if (!noProxy) {
    return false;
  }
  return noProxy
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry === '*') {
        return true;
      }
      const [entryHost, entryPort] = entry.split(':');
      if (entryPort && entryPort !== target.port) {
        return false;
      }
      const domain = entryHost.replace(/^\*?\./, '');
      return host === domain || host.endsWith(`.${domain}`);
    });
}

export function getProxyUrlFromEnv(
  targetUrl: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch (e) {
    return undefined;
  }
  if (isBypassedByNoProxy(target, env.NO_PROXY ?? env.no_proxy)) {
    return undefined;
  }
  const proxyUrl =
    target.protocol === 'https:'
      ? (env.HTTPS_PROXY ?? env.https_proxy)
      : (env.HTTP_PROXY ?? env.http_proxy);
  return proxyUrl || undefined;
}

export function getProxyAgent(options: GetProxyAgentParams): ProxyAgent {
  const isHttps = options.targetUrl.startsWith('https:');
  const agentOptions = getProxyAgentOptions(options);
  const agent: ProxyAgent = isHttps
    ? new HttpsProxyAgent(options.proxyUrl, agentOptions)
    : new HttpProxyAgent(options.proxyUrl, agentOptions);

  return agent;
}

export function getProxyAgentOptions(options: GetProxyAgentParams): HttpsProxyAgentOptions<string> {
  const endpointParsed = new URL(options.targetUrl);
  const proxyParsed = new URL(options.proxyUrl);

  return {
    host: proxyParsed.hostname,
    port: Number(proxyParsed.port),
    protocol: proxyParsed.protocol,
    ...(proxyParsed.username && { username: proxyParsed.username, password: proxyParsed.password }),
    // The headers to send
    headers: options.proxyHeaders || {
      // the proxied URL's host is put in the header instead of the server's actual host
      Host: endpointParsed.host,
    },
    // do not fail on invalid certs if value is false
    rejectUnauthorized: options.proxyRejectUnauthorizedCertificates,
  };
}
