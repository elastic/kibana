/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import type { ToolingLog } from '@kbn/tooling-log';

export interface Connection {
  readonly kibanaUrl: string;
  readonly username: string;
  readonly password: string;
  readonly space: string;
}

const readOption = (flags: Record<string, unknown>, name: string, fallback: string): string => {
  const value = flags[name];
  // getopts stores a declared string flag as "" when the flag is omitted.
  if (value === undefined || value === '') {
    return fallback;
  }
  if (typeof value !== 'string') {
    throw createFailError(`--${name} expects a single string.`);
  }
  return value;
};

const parseAuth = (auth: string): { username: string; password: string } => {
  const separator = auth.indexOf(':');
  if (separator <= 0) {
    throw createFailError('--auth must be user:password.');
  }
  return { username: auth.slice(0, separator), password: auth.slice(separator + 1) };
};

const withoutTrailingSlash = (url: URL): string => {
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  return `${url.origin}${path}`;
};

/**
 * Kibana dev mode redirects `/` to a random 3-character base path. API calls have to use it.
 */
const resolveDevBasePath = async (rawUrl: string, log: ToolingLog): Promise<string> => {
  const url = new URL(rawUrl);
  if (url.pathname !== '/' && url.pathname !== '') {
    return withoutTrailingSlash(url);
  }

  try {
    const response = await fetch(url.origin, { method: 'GET', redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') ?? '';
      let pathname: string;
      try {
        pathname = new URL(location, url.origin).pathname;
      } catch {
        pathname = location;
      }
      if (/^\/\w{3}$/.test(pathname)) {
        const resolved = `${url.origin}${pathname}`;
        log.debug(`Detected dev mode base path ${pathname}`);
        return resolved;
      }
    }
  } catch (err) {
    log.warning(
      `Could not probe ${url.origin} (${
        err instanceof Error ? err.message : String(err)
      }). Using the URL as given.`
    );
  }

  return withoutTrailingSlash(url);
};

export const resolveConnection = async (
  flags: Record<string, unknown>,
  log: ToolingLog
): Promise<Connection> => {
  const rawUrl = readOption(flags, 'kibana-url', 'http://localhost:5601');
  const auth = parseAuth(readOption(flags, 'auth', 'elastic:changeme'));
  const space = readOption(flags, 'space', 'default');
  const kibanaUrl = await resolveDevBasePath(rawUrl, log);
  log.info(`Kibana ${kibanaUrl} space ${space}`);
  return { kibanaUrl, space, ...auth };
};
