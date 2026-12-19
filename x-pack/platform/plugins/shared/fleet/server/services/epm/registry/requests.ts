/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import type { ReadableStream as WebReadableStream } from 'stream/web';

import pRetry from 'p-retry';
import type { Dispatcher } from 'undici';

import { streamToString } from '../streams';
import { appContextService } from '../../app_context';
import { RegistryError, RegistryConnectionError, RegistryResponseError } from '../../../errors';
import type { RegistryConnectionErrorType } from '../../../../common/types';

import { airGappedUtils } from '../airgapped';

import { getProxyDispatcher, getRegistryProxyUrl } from './proxy';

type FailedAttemptErrors = pRetry.FailedAttemptError | Error;

type RegistryRequestInit = RequestInit & { dispatcher?: Dispatcher };

/**
 * A network failure reported by fetch. fetch rejects with a `TypeError` whose `cause` holds the
 * Node system error, but p-retry never retries a `TypeError`, so it's rethrown as this error.
 */
export class FetchSystemError extends Error {
  public readonly code?: string;

  constructor(url: string, cause: Error & { code?: string }) {
    super(`request to ${url} failed, reason: ${cause.message}`, { cause });
    this.name = 'FetchSystemError';
    this.code = cause.code;
  }
}

// fetch rejects with a `TypeError` for network failures, and the underlying Node.js (or undici)
// error with its system `code` is exposed as the `cause`. An invalid URL is rejected the same way
// (`ERR_INVALID_URL`), but retrying it is pointless, so it's left as a plain `TypeError`.
function toFetchSystemError(url: string, error: unknown): unknown {
  const { name, cause } = (error ?? {}) as { name?: string; cause?: unknown };
  if (name !== 'TypeError' || typeof cause !== 'object' || cause === null) {
    return error;
  }
  const { code } = cause as { code?: unknown };
  if (typeof code !== 'string' || code === 'ERR_INVALID_URL') {
    return error;
  }
  return new FetchSystemError(url, cause as Error & { code: string });
}

// fetch rejects a URL with a user name and password, so they are sent as Basic authorization instead.
function withoutCredentials(url: string): { href: string; authorization?: string } {
  if (!URL.canParse(url)) {
    return { href: url };
  }
  const parsed = new URL(url);
  if (!parsed.username && !parsed.password) {
    return { href: url };
  }
  const credentials = `${decodeURIComponent(parsed.username)}:${decodeURIComponent(
    parsed.password
  )}`;
  parsed.username = '';
  parsed.password = '';
  return {
    href: parsed.href,
    authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
  };
}

// not sure what to call this function, but we're not exporting it
async function registryFetch(url: string) {
  let response: Response;
  try {
    const { href, authorization } = withoutCredentials(url);
    const options = getFetchOptions(url);
    response = await fetch(
      href,
      authorization
        ? { ...options, headers: { ...options.headers, Authorization: authorization } }
        : options
    );
  } catch (error) {
    throw toFetchSystemError(url, error);
  }

  if (response.ok) {
    return response;
  } else {
    // 4xx & 5xx responses
    // An unread body keeps its connection busy until it's garbage-collected.
    await response.body?.cancel().catch(() => {});
    const { status, statusText, url: resUrl } = response;
    const message = `'${status} ${statusText}' error response from package registry at ${
      resUrl || url
    }`;
    const responseError = new RegistryResponseError(message, status);

    // retry 5xx errors
    if (status >= 500) {
      throw responseError;
    }
    throw new pRetry.AbortError(responseError);
  }
}

export async function getResponse(url: string, retries: number = 5): Promise<Response | null> {
  const logger = appContextService.getLogger();

  if (airGappedUtils().shouldSkipRegistryRequests) {
    logger.debug(
      'getResponse: isAirGapped enabled and no registryUrl or RegistryProxyUrl configured, skipping registry requests'
    );
    return null;
  }

  try {
    // we only want to retry certain failures like network issues
    // the rest should only try the one time then fail as they do now
    const response = await pRetry(() => registryFetch(url), {
      factor: 2,
      retries,
      onFailedAttempt: (error) => {
        // we only want to retry certain types of errors, like `ECONNREFUSED` and other operational errors
        // and let the others through without retrying
        //
        // throwing in onFailedAttempt will abandon all retries & fail the request
        // we only want to retry system errors, so re-throw for everything else
        if (!isSystemError(error) && !isRegistry5xxError(error)) {
          throw error;
        }
      },
    });
    return response;
  } catch (error) {
    // isSystemError here means we didn't succeed after max retries
    if (isSystemError(error)) {
      const { type, reason } = categorizeRegistryConnectionError(error);
      throw new RegistryConnectionError(
        `Error connecting to package registry: ${error.message} (type: ${type}${
          reason ? `, reason: ${reason}` : ''
        })`,
        { type, reason }
      );
    }
    // don't wrap our own errors
    if (error instanceof RegistryError) {
      throw error;
    } else {
      throw new RegistryError(error);
    }
  }
}

export async function getResponseStream(
  url: string,
  retries?: number
): Promise<NodeJS.ReadableStream> {
  const logger = appContextService.getLogger();
  const res = await getResponse(url, retries);
  try {
    if (res?.body) {
      return Readable.fromWeb(res.body as WebReadableStream);
    }
    throw new RegistryResponseError('getResponseStream - Error connecting to the registry');
  } catch (error) {
    logger.error(`getResponseStream error: ${error}`);
    throw error;
  }
}

export async function getResponseStreamWithSize(
  url: string,
  retries?: number
): Promise<{ stream: NodeJS.ReadableStream; size?: number }> {
  const logger = appContextService.getLogger();
  try {
    const res = await getResponse(url, retries);
    if (res?.body) {
      const contentLengthHeader = res.headers.get('Content-Length');
      const contentLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : undefined;

      return {
        stream: Readable.fromWeb(res.body as WebReadableStream),
        size: contentLength && !isNaN(contentLength) ? contentLength : undefined,
      };
    }
    throw new RegistryResponseError('getResponseStreamWithSize - Error connecting to the registry');
  } catch (error) {
    logger.error(`getResponseStream error: ${error}`);
    throw error;
  }
}

export async function fetchUrl(url: string, retries?: number): Promise<string> {
  const logger = appContextService.getLogger();
  try {
    return getResponseStream(url, retries).then(streamToString);
  } catch (error) {
    logger.warn(`fetchUrl - failed with error: ${error}`);
    throw error;
  }
}

function isSystemError(error: FailedAttemptErrors): error is FetchSystemError {
  return error instanceof FetchSystemError || error.name === 'FetchSystemError';
}

// Node system error codes grouped into operator-facing categories. The Elasticsearch
// client in Kibana applies similar categorization to its connection failures.
const REGISTRY_ERROR_CODES_BY_TYPE: Record<
  Exclude<RegistryConnectionErrorType, 'unknown'>,
  readonly string[]
> = {
  timeout: [
    'ETIMEDOUT',
    'ESOCKETTIMEDOUT',
    'ECONNABORTED',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
  ],
  dns: ['ENOTFOUND', 'EAI_AGAIN'],
  connection: [
    'ECONNREFUSED',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EPIPE',
    'EPROTO',
    'UND_ERR_SOCKET',
  ],
};

// Maps a fetch system error to a failure `type` (timeout/dns/connection/unknown) and a
// `reason` (the raw Node or undici error code) so operators can distinguish EPR failure modes.
// NOTE: an aborted request (e.g. `AbortSignal.timeout`) rejects with a `TimeoutError` or
// `AbortError` instead, which bypasses `isSystemError` and falls through to the generic
// `RegistryError`. We don't abort registry requests, so this categorization doesn't handle them.
export function categorizeRegistryConnectionError(error: FailedAttemptErrors): {
  type: RegistryConnectionErrorType;
  reason?: string;
} {
  const code = isSystemError(error) ? error.code : undefined;

  if (!code) {
    return { type: 'unknown' };
  }

  const matchedType = (
    Object.keys(REGISTRY_ERROR_CODES_BY_TYPE) as Array<keyof typeof REGISTRY_ERROR_CODES_BY_TYPE>
  ).find((type) => REGISTRY_ERROR_CODES_BY_TYPE[type].includes(code));

  return { type: matchedType ?? 'unknown', reason: code };
}

function isRegistry5xxError(error: FailedAttemptErrors): boolean {
  return (
    (error instanceof RegistryResponseError || error.name === 'RegistryResponseError') &&
    ((error as RegistryResponseError)?.status ?? 0) >= 500
  );
}

export function getFetchOptions(targetUrl: string): RegistryRequestInit {
  const options: RegistryRequestInit = {
    headers: {
      'User-Agent': `Kibana/${appContextService.getKibanaVersion()} node-fetch`,
    },
  };
  const proxyUrl = getRegistryProxyUrl();
  if (!proxyUrl) {
    return options;
  }

  const logger = appContextService.getLogger();
  logger.debug(`Using ${proxyUrl} as proxy for ${targetUrl}`);

  options.dispatcher = getProxyDispatcher({ proxyUrl });
  return options;
}
