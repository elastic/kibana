/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { isFile } from './extract_config_files';
import type { ProxyForwarder } from './proxy_forwarder';
import { startProxyForwarder } from './proxy_forwarder';

const EIS_URL_SETTING = 'xpack.inference.elastic.url';
const EIS_CERTIFICATE_AUTHORITIES_SETTING =
  'xpack.inference.elastic.http.ssl.certificate_authorities';
const INFERENCE_PROXY_HOST_SETTING = 'xpack.inference.http.proxy.host';
const INFERENCE_PROXY_PORT_SETTING = 'xpack.inference.http.proxy.port';

/**
 * The forward proxy named by `HTTPS_PROXY` that a node's outbound inference traffic should go
 * through, or `undefined` when the node should not use one.
 *
 * Constraints that shape this:
 * - There is no bypass list in Elasticsearch: once set, every external inference request uses the
 *   proxy. Nodes that are not pointed at an `https` EIS URL (e.g. tests using a local mock inference
 *   server) get no proxy.
 * - Only plain-HTTP proxies are supported, `CONNECT` is used to tunnel HTTPS. An `https://` proxy
 *   URL is ignored instead of failing node startup.
 */
export const getInferenceProxyUrl = (
  esArgs: ReadonlyMap<string, string>,
  env: NodeJS.ProcessEnv = process.env
): URL | undefined => {
  const proxyUrl = env.HTTPS_PROXY || env.https_proxy;
  if (!proxyUrl || !esArgs.get(EIS_URL_SETTING)?.startsWith('https://')) {
    return undefined;
  }

  let proxy: URL;
  try {
    proxy = new URL(proxyUrl);
  } catch (e) {
    return undefined;
  }
  return proxy.protocol === 'http:' && proxy.hostname ? proxy : undefined;
};

/** Whoever sets the proxy host or port explicitly owns the proxy configuration, so none of it is filled in */
const hasExplicitProxy = (esArgs: ReadonlyMap<string, string>) =>
  esArgs.has(INFERENCE_PROXY_HOST_SETTING) || esArgs.has(INFERENCE_PROXY_PORT_SETTING);

/**
 * Elasticsearch settings that send its outbound inference traffic through the forward proxy named
 * by `HTTPS_PROXY`, for a node that is configured to call the Elastic Inference Service (EIS).
 *
 * The Elasticsearch JVM does not read `HTTPS_PROXY` (or the `https.proxyHost` system properties) for
 * inference requests, so on an egress-restricted CI agent the EIS authorization request times out
 * even though the agent has a proxy. Elasticsearch has its own static settings for this, which are
 * only recognized by Elasticsearch 9.7 and later.
 *
 * The CI proxy also intercepts TLS, so the EIS certificate Elasticsearch sees is issued by the
 * proxy's CA, which the bundled JDK does not trust. When `SSL_CERT_FILE` names an existing CA bundle
 * (the agent exports one that merges the proxy CA into the system CAs), it is set as the EIS
 * client's `certificate_authorities`. `extractConfigFiles` copies it into the Elasticsearch config
 * directory, as Elasticsearch only reads files from there. That replaces the JDK's default trust for
 * this client, which is fine as long as the bundle contains the system CAs too.
 *
 * Explicit `esArgs` win: a setting that is already present is never replaced, and an explicit proxy host
 * or port means the caller configures the proxy, so neither is taken from `HTTPS_PROXY`.
 *
 * @param esArgs the Elasticsearch settings already resolved for the node
 * @param env the environment to read the proxy from
 * @param via an address to use as the proxy instead of the one in `HTTPS_PROXY`, see {@link setupInferenceProxy}
 * @returns the extra `[setting, value]` pairs to add, empty when no proxy applies
 */
export const getInferenceProxyEsArgs = (
  esArgs: ReadonlyMap<string, string>,
  env: NodeJS.ProcessEnv = process.env,
  via?: { host: string; port: number }
): Array<[string, string]> => {
  const proxy = getInferenceProxyUrl(esArgs, env);
  if (!proxy) {
    return [];
  }

  const settings: Array<[string, string]> = [];
  if (!hasExplicitProxy(esArgs)) {
    settings.push([INFERENCE_PROXY_HOST_SETTING, via?.host ?? proxy.hostname]);
    // URL#port is empty for the scheme's default port, which matches the Elasticsearch default (80)
    const port = via ? String(via.port) : proxy.port;
    if (port) {
      settings.push([INFERENCE_PROXY_PORT_SETTING, port]);
    }
  }
  // Elasticsearch fails to start when a configured CA file is missing, so only reference an existing one
  if (env.SSL_CERT_FILE && isFile(env.SSL_CERT_FILE)) {
    settings.push([EIS_CERTIFICATE_AUTHORITIES_SETTING, env.SSL_CERT_FILE]);
  }

  return settings.filter(([setting]) => !esArgs.has(setting));
};

/**
 * Resolves the inference proxy settings for a node, and starts a local forwarder when they need one.
 *
 * Elasticsearch's inference proxy settings have no place for credentials, but the CI proxy requires
 * basic authentication and answers `407 Proxy Authentication Required` otherwise. When the proxy URL
 * carries credentials, a forwarder that adds them is started and the node is pointed at it instead.
 * The caller owns the forwarder and must close it when the node stops.
 *
 * No forwarder is started when the proxy has no credentials, or when the proxy host or port is already
 * set explicitly in `esArgs`.
 */
export const setupInferenceProxy = async (
  esArgs: ReadonlyMap<string, string>,
  { log, env = process.env }: { log: ToolingLog; env?: NodeJS.ProcessEnv }
): Promise<{ settings: Array<[string, string]>; forwarder?: ProxyForwarder }> => {
  const proxy = getInferenceProxyUrl(esArgs, env);
  if (!proxy) {
    return { settings: [] };
  }

  const forwarder =
    proxy.username && !hasExplicitProxy(esArgs)
      ? await startProxyForwarder({ upstream: proxy, log })
      : undefined;

  return { settings: getInferenceProxyEsArgs(esArgs, env, forwarder), forwarder };
};
