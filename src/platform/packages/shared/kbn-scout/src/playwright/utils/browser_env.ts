/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const PROXY_ENV_VARS: readonly string[] = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
];

/** Returns the browser's environment without proxy variables on Citadel builds, `undefined` otherwise. */
export const getBrowserEnvWithoutProxy = (): Record<string, string> | undefined => {
  if (process.env.USE_CITADEL_PROXY !== 'true') {
    return undefined;
  }

  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !PROXY_ENV_VARS.includes(name)) {
      env[name] = value;
    }
  }
  return env;
};

export interface BrowserProxy {
  server: string;
  username?: string;
  password?: string;
  bypass?: string;
}

/**
 * Returns the Citadel proxy in the form Playwright accepts on Citadel builds, `undefined` otherwise.
 * Chromium drops credentials embedded in a proxy URL, but Playwright answers the proxy's
 * authentication challenge itself when it gets them as separate options.
 */
export const getBrowserProxy = (): BrowserProxy | undefined => {
  if (process.env.USE_CITADEL_PROXY !== 'true') {
    return undefined;
  }

  const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxyUrl) {
    return undefined;
  }

  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch (error) {
    return undefined;
  }

  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  return {
    server: `${url.protocol}//${url.host}`,
    ...(url.username
      ? {
          username: decodeURIComponent(url.username),
          password: decodeURIComponent(url.password),
        }
      : {}),
    ...(noProxy ? { bypass: noProxy } : {}),
  };
};
