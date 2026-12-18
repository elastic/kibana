/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { ProxyForwarder } from './proxy_forwarder';
import { startProxyForwarder } from './proxy_forwarder';

/**
 * On an egress-restricted CI agent Elasticsearch can only reach the Elastic Inference Service (EIS)
 * through the agent's proxy, which `HTTPS_PROXY` points at. Elasticsearch ignores that variable, and
 * its own proxy settings (9.7+) cannot carry the credentials the proxy requires, so this starts a
 * local forwarder that adds them and points the `esArgs` at it. The proxy also intercepts TLS, so the
 * EIS client is told to trust the CA bundle the agent exports in `SSL_CERT_FILE`.
 *
 * Only applies to a node configured with an `https` EIS URL and a plain-HTTP proxy URL with
 * credentials, so it leaves local mock inference servers and a developer's own proxy alone, as
 * Elasticsearch has no bypass list.
 *
 * @returns the forwarder, which the caller must close when the node stops, if one was started
 */
export const setupInferenceProxy = async (
  esArgs: Map<string, string>,
  log: ToolingLog
): Promise<ProxyForwarder | undefined> => {
  const { HTTPS_PROXY, SSL_CERT_FILE } = process.env;
  if (!HTTPS_PROXY || !esArgs.get('xpack.inference.elastic.url')?.startsWith('https://')) {
    return undefined;
  }

  let proxy: URL;
  try {
    proxy = new URL(HTTPS_PROXY);
  } catch (e) {
    return undefined;
  }
  if (proxy.protocol !== 'http:' || !proxy.username) {
    return undefined;
  }

  const forwarder = await startProxyForwarder({ upstream: proxy, log });
  esArgs.set('xpack.inference.http.proxy.host', forwarder.host);
  esArgs.set('xpack.inference.http.proxy.port', String(forwarder.port));
  if (SSL_CERT_FILE) {
    esArgs.set('xpack.inference.elastic.http.ssl.certificate_authorities', SSL_CERT_FILE);
  }
  return forwarder;
};
