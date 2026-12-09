/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import nodeFetch, { Headers } from 'node-fetch';
import type { RequestInfo, RequestInit, Response } from 'node-fetch';
import type { Logger } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { recordConnectorRedirect } from './connector_metrics';
import { getCustomAgents } from './get_custom_agents';
import { isSameOriginRedirect, removeCrossOriginUnsafeHeaders } from './redirect_headers';

const MAX_REDIRECTS = 20;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export type NodeFetch = (url: RequestInfo, init?: RequestInit) => Promise<Response>;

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
  fetch?: NodeFetch;
}

const toUrlString = (url: RequestInfo): string => {
  if (typeof url === 'string') {
    return url;
  }
  if ('href' in url) {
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
 * Wraps node-fetch for connector SDKs that do not use axios: every redirect hop is checked against
 * xpack.actions.allowedHosts, and a cross-origin hop keeps only headers that are safe to send to another host.
 */
export const createRedirectSafeFetch = ({
  configurationUtilities,
  logger,
  connectorType,
  fetch = nodeFetch,
}: CreateRedirectSafeFetchOpts): NodeFetch => {
  const follow = async (
    url: string,
    init: RequestInit,
    redirectCount: number
  ): Promise<Response> => {
    // Each hop gets its own signal so a redirect response can be closed without aborting the caller.
    const hop = new AbortController();
    const { signal: callerSignal } = init;
    const abortHop = () => hop.abort();
    if (callerSignal?.aborted) {
      hop.abort();
    }
    callerSignal?.addEventListener('abort', abortHop);

    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: hop.signal, redirect: 'manual' });
    } catch (error) {
      callerSignal?.removeEventListener('abort', abortHop);
      throw error;
    }

    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || location == null) {
      // The caller can still cancel while the body streams. After a clean end only the listener is
      // removed; a body that errors or closes early also aborts the hop so its socket closes.
      const detach = () => callerSignal?.removeEventListener('abort', abortHop);
      const { body } = response;
      if (!body?.once) {
        detach();
        return response;
      }
      let settled = false;
      const settle = (cleanEnd: boolean): boolean => {
        if (settled) {
          return false;
        }
        settled = true;
        detach();
        if (!cleanEnd) {
          // node-fetch reports the abort as another error on the body.
          body.on('error', () => {});
        }
        return !cleanEnd;
      };
      body.once('end', () => settle(true));
      body.once('close', () => {
        if (settle(false)) {
          hop.abort();
        }
      });
      body.once('error', () => {
        // node-fetch emits the abort on the body as an AbortError. Aborting only after this error
        // has reached every listener keeps the caller from seeing a cancellation instead of it.
        if (settle(false)) {
          setImmediate(() => hop.abort());
        }
      });
      return response;
    }

    // The redirect body is never read. Aborting closes the socket instead of draining the body,
    // and node-fetch reports the abort as an error on the body, which is expected here.
    callerSignal?.removeEventListener('abort', abortHop);
    response.body?.on?.('error', () => {});
    hop.abort();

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

    if (new URL(url).origin !== new URL(nextUrl).origin) {
      // The original agent carries proxy and TLS settings (including client certificates) for the
      // original host, so the new origin gets the agent configured for it. Only the origin is
      // passed, because the helper logs the URL and the redirect path or query can hold secrets.
      const { httpAgent, httpsAgent } = getCustomAgents(
        configurationUtilities,
        logger,
        new URL(nextUrl).origin
      );
      next.agent = nextUrl.startsWith('https:') ? httpsAgent : httpAgent;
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

    return follow(nextUrl, next, redirectCount + 1);
  };

  return async (url, init) => {
    const urlString = toUrlString(url);
    configurationUtilities.ensureUriAllowed(urlString);
    return follow(urlString, init ?? {}, 0);
  };
};
