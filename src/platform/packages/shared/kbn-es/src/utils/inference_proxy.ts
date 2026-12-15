/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const EIS_URL_SETTING = 'xpack.inference.elastic.url';
const INFERENCE_PROXY_HOST_SETTING = 'xpack.inference.http.proxy.host';
const INFERENCE_PROXY_PORT_SETTING = 'xpack.inference.http.proxy.port';

/**
 * Elasticsearch settings that send its outbound inference traffic through the forward proxy named
 * by `HTTPS_PROXY`, for a node that is configured to call the Elastic Inference Service (EIS).
 *
 * The Elasticsearch JVM does not read `HTTPS_PROXY` (or the `https.proxyHost` system properties) for
 * inference requests, so on an egress-restricted CI agent the EIS authorization request times out
 * even though the agent has a proxy. Elasticsearch has its own static settings for this, which are
 * only recognized by Elasticsearch 9.7 and later.
 *
 * Constraints that shape this function:
 * - There is no bypass list: once set, every external inference request uses the proxy. Nodes that
 *   are not pointed at an `https` EIS URL (e.g. tests using a local mock inference server) get no
 *   proxy settings.
 * - Only plain-HTTP proxies are supported, `CONNECT` is used to tunnel HTTPS. An `https://` proxy
 *   URL is ignored instead of failing node startup.
 * - Explicit `esArgs` win: a setting that is already present is never replaced.
 *
 * @param esArgs the Elasticsearch settings already resolved for the node
 * @param env the environment to read the proxy from
 * @returns the extra `[setting, value]` pairs to add, empty when no proxy applies
 */
export const getInferenceProxyEsArgs = (
  esArgs: ReadonlyMap<string, string>,
  env: NodeJS.ProcessEnv = process.env
): Array<[string, string]> => {
  const proxyUrl = env.HTTPS_PROXY || env.https_proxy;
  if (!proxyUrl || !esArgs.get(EIS_URL_SETTING)?.startsWith('https://')) {
    return [];
  }

  let proxy: URL;
  try {
    proxy = new URL(proxyUrl);
  } catch (e) {
    return [];
  }
  if (proxy.protocol !== 'http:' || !proxy.hostname) {
    return [];
  }

  const settings: Array<[string, string]> = [[INFERENCE_PROXY_HOST_SETTING, proxy.hostname]];
  // URL#port is empty for the scheme's default port, which matches the Elasticsearch default (80)
  if (proxy.port) {
    settings.push([INFERENCE_PROXY_PORT_SETTING, proxy.port]);
  }

  return settings.filter(([setting]) => !esArgs.has(setting));
};
