/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import type { Dispatcher } from 'undici';
import type { Logger } from '@kbn/core/server';
import type { SSLSettings } from '@kbn/actions-utils';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { recordConnectorRedirect } from './connector_metrics';
import { getCustomDispatcher } from './get_custom_dispatcher';
import { isSameOriginRedirect, removeCrossOriginUnsafeHeaders } from './redirect_headers';

const MAX_REDIRECTS = 20;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Node.js SDKs, like OpenAI's, also pass their own http(s) `agent`, which fetch does not use. */
export type RedirectSafeFetchInit = RequestInit & { agent?: unknown };
export type RedirectSafeFetch = (
  url: string | URL,
  init?: RedirectSafeFetchInit
) => Promise<Response>;

/**
 * Thrown when a redirect points at a host outside xpack.actions.allowedHosts. The message names only
 * the hostname, so callers can show it to users.
 */
export class RedirectNotAllowedError extends Error {
  constructor(hostname: string) {
    super(
      `Connector request was redirected to "${hostname}", which is not added to the Kibana config xpack.actions.allowedHosts`
    );
    this.name = 'RedirectNotAllowedError';
  }
}

interface CreateRedirectSafeFetchOpts {
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
  /** Connector type reported in the redirect metric. */
  connectorType?: string;
  /** Connector SSL settings, such as client certificates, only used for the origin of the request. */
  sslOverrides?: SSLSettings;
  fetch?: RedirectSafeFetch;
}

const toUrlString = (url: string | URL): string => {
  if (typeof url === 'string') {
    return url;
  }
  if (url instanceof URL) {
    return url.href;
  }
  throw new Error('Connector fetch only supports URL strings and URL objects');
};

// RFC 9110 15.4: 303 turns any method but GET/HEAD into GET, and clients turn POST into GET on 301/302.
const changesToGet = (status: number, method: string): boolean =>
  (status === 303 && method !== 'GET' && method !== 'HEAD') ||
  ((status === 301 || status === 302) && method === 'POST');

const isReplayableBody = (body: RequestInit['body']): boolean =>
  body == null || typeof body === 'string' || Buffer.isBuffer(body);

const toHeaderRecord = (headers: RequestInit['headers']): Record<string, string> => {
  const record: Record<string, string> = {};
  new Headers(headers).forEach((value, name) => {
    record[name] = value;
  });
  return record;
};

/**
 * Wraps fetch for connector SDKs that do not use axios: every redirect hop is checked against
 * xpack.actions.allowedHosts, a cross-origin hop keeps only headers that are safe to send to another host,
 * and each hop uses the proxy and SSL settings configured for its origin.
 */
export const createRedirectSafeFetch = ({
  configurationUtilities,
  logger,
  connectorType,
  sslOverrides,
  fetch: fetchImpl,
}: CreateRedirectSafeFetchOpts): RedirectSafeFetch => {
  const dispatchers = new Map<string, Dispatcher | undefined>();

  // Only the origin is passed, because the helper logs the URL and the path or query can hold secrets.
  const getDispatcher = (origin: string, withSslOverrides: boolean): Dispatcher | undefined => {
    const key = `${origin} ${withSslOverrides}`;
    if (!dispatchers.has(key)) {
      dispatchers.set(
        key,
        getCustomDispatcher(
          configurationUtilities,
          logger,
          origin,
          withSslOverrides ? sslOverrides : undefined
        )
      );
    }
    return dispatchers.get(key);
  };

  const follow = async (
    url: string,
    init: RequestInit,
    redirectCount: number,
    requestOrigin: string
  ): Promise<Response> => {
    const { origin } = new URL(url);
    const dispatcher = getDispatcher(origin, origin === requestOrigin);
    const response = await (fetchImpl ?? fetch)(url, {
      ...init,
      redirect: 'manual',
      ...(dispatcher ? { dispatcher } : {}),
    });

    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || location == null) {
      return response;
    }

    // The redirect body is never read. Cancelling it closes the connection instead of draining the body.
    response.body?.cancel().catch(() => {});

    if (redirectCount >= MAX_REDIRECTS) {
      throw new Error(`Maximum number of redirects (${MAX_REDIRECTS}) exceeded`);
    }

    const nextUrl = new URL(location, url).toString();
    const { hostname: nextHostname } = new URL(nextUrl);
    if (!configurationUtilities.isHostnameAllowed(nextHostname)) {
      throw new RedirectNotAllowedError(nextHostname);
    }

    const method = (init.method ?? 'GET').toUpperCase();
    const headers = toHeaderRecord(init.headers);
    const next: RequestInit = { ...init, headers };

    if (changesToGet(response.status, method)) {
      next.method = 'GET';
      delete next.body;
      for (const name of Object.keys(headers).filter((header) => header.startsWith('content-'))) {
        delete headers[name];
      }
    } else if (!isReplayableBody(init.body)) {
      throw new Error(`Cannot resend a streamed request body after a ${response.status} redirect`);
    }

    const crossOrigin = !isSameOriginRedirect(url, nextUrl);
    const removed = crossOrigin ? removeCrossOriginUnsafeHeaders(headers) : [];

    recordConnectorRedirect({
      connectorType,
      statusCode: response.status,
      crossOrigin,
      headersRemoved: removed.length > 0,
    });

    if (removed.length > 0) {
      logger.debug(
        `Removed headers [${removed.join(
          ', '
        )}] from a connector request redirected to another origin (${nextHostname})`
      );
    }

    return follow(nextUrl, next, redirectCount + 1, requestOrigin);
  };

  return async (url, init = {}) => {
    const urlString = toUrlString(url);
    configurationUtilities.ensureUriAllowed(urlString);
    return follow(urlString, omit(init, 'agent'), 0, new URL(urlString).origin);
  };
};
