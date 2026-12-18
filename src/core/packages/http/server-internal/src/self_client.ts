/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Dispatcher } from 'undici';
import type { Logger } from '@kbn/logging';
import type {
  AuthHeaders,
  HttpSelfFetchHeaders,
  HttpSelfFetchOptions,
  HttpSelfResponse,
  HttpSelfScopedClient,
  HttpSelfCredentialRefresher,
  HttpSelfCredentialRefresherResult,
  HttpSelfCredentialRefresherToolkit,
  HttpSelfService,
  HttpSelfUnauthorizedErrorHandler,
  HttpSelfUnauthorizedErrorHandlerResult,
  HttpSelfUnauthorizedErrorHandlerToolkit,
  HttpServerInfo,
  IAuthHeadersStorage,
  IBasePath,
  KibanaRequest,
} from '@kbn/core-http-server';
import {
  ELASTIC_HTTP_VERSION_HEADER,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';
import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import { getSpaceUrlPrefix } from '@kbn/core-spaces-common';
import type { HttpConfig } from './http_config';
import { SelfHttpDispatcherProvider } from './self_client_dispatcher';
import { SELF_CALL_AUTH_CHALLENGE_HEADER, SELF_CALL_HEADER } from './self_client_observer';

const JSON_CONTENT = /^(application\/(json|x-javascript)|text\/(x-)?javascript|x-json)(;.*)?$/;
const DEFAULT_TIMEOUT_MS = 60_000;
const KIBANA_VERSION_HEADER = 'kbn-version';
// The secondary variant has no shared constant, and the Elasticsearch client that owns the
// canonical one is not a dependency here. Kept honest by the tests that assert a caller cannot set
// either of them.
const ES_SECONDARY_CLIENT_AUTHENTICATION_HEADER = 'es-secondary-x-client-authentication';

/**
 * Returns the UIAM internal-caller attestation for `outboundAuthorization`, or nothing.
 * @internal
 */
export type SelfClientUiamAttestationGetter = (
  request: KibanaRequest,
  outboundAuthorization: string | null
) => string | undefined;

/**
 * Returns whether `value` is Kibana's own UIAM client authentication, as opposed to one relayed
 * by an upstream caller.
 * @internal
 */
export type SelfClientOwnClientAuthenticationCheck = (value: string) => boolean;

export const SELF_CALL_RECURSION_ERROR =
  'Refusing Kibana self HTTP call because a self call cannot issue another self call.';
export const SELF_CALL_MTLS_ERROR =
  'Kibana self HTTP calls do not support local calls when server.ssl.clientAuthentication is required.';

const FORWARDED_REQUEST_HEADER_NAMES = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'content-type',
  'origin',
  'referer',
  'user-agent',
  'x-elastic-product-origin',
  'x-kbn-context',
]);

interface HttpSelfClientParams {
  readonly basePath: IBasePath;
  readonly authRequestHeaders: IAuthHeadersStorage;
  readonly getServerInfo: () => HttpServerInfo;
  readonly getHttpConfig: () => HttpConfig;
  readonly kibanaVersion: string;
  readonly log: Logger;
  readonly target: 'auto' | 'local';
  readonly getUiamAttestationGetter?: () => SelfClientUiamAttestationGetter | undefined;
  readonly getOwnClientAuthenticationCheck?: () =>
    | SelfClientOwnClientAuthenticationCheck
    | undefined;
  readonly getUnauthorizedErrorHandler?: () => HttpSelfUnauthorizedErrorHandler | undefined;
  readonly getCredentialRefresher?: () => HttpSelfCredentialRefresher | undefined;
}

interface SelfFetchInit extends RequestInit {
  dispatcher?: Dispatcher;
}

type SelfCallTargetMode = 'local' | 'public';

/** Where one self call goes. */
interface SelfCallTarget {
  readonly mode: SelfCallTargetMode;
  readonly baseUrl: URL;
}

/** The parts of a self call that do not depend on its credential, validated and built once. */
interface PreparedSelfRequest {
  readonly method: string;
  readonly url: URL;
  readonly body: BodyInit | null | undefined;
  /** Whether the body was serialized to JSON, so a call without a content type gets that one. */
  readonly isJsonBody: boolean;
}

export interface InternalHttpSelfService extends HttpSelfService {
  close(): Promise<void>;
}

interface HttpSelfFetchError<TResponseBody = unknown> extends Error {
  readonly request: Request;
  readonly response?: Response;
  readonly body?: TResponseBody;
}

export const createInternalHttpSelfClient = (
  params: HttpSelfClientParams
): InternalHttpSelfService => {
  const dispatcherProvider = new SelfHttpDispatcherProvider(params);
  return {
    asScoped: (request) => new InternalHttpSelfScopedClient(params, request, dispatcherProvider),
    close: () => dispatcherProvider.close(),
  };
};

class InternalHttpSelfScopedClient implements HttpSelfScopedClient {
  constructor(
    private readonly params: HttpSelfClientParams,
    private readonly request: KibanaRequest,
    private readonly dispatcherProvider: SelfHttpDispatcherProvider
  ) {}

  public async fetch<TResponseBody = unknown, TRequestBody = unknown>(
    path: string,
    options: HttpSelfFetchOptions<TRequestBody> = {}
  ): Promise<TResponseBody | HttpSelfResponse<TResponseBody, TRequestBody>> {
    validateFetchArguments(path, options);
    // Resolved once, so a config reload during the call cannot pair this URL with another
    // target's TLS profile or logs.
    const target = this.resolveTarget(options.target);
    this.validateRequestContext(target.mode);

    const fetchOptions = { ...options, path };
    const prepared = this.prepareRequest(path, options, target.baseUrl);
    let request: Request | undefined;
    let response: Response | undefined;
    this.logAttempt(prepared.method, false, target.mode);
    const cleanup: Array<() => void> = [];

    try {
      // A single signal for the whole call, so the caller's timeout stays a true wall-clock budget
      // that also covers waiting for a credential refresh between the two attempts.
      const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
      const signal = this.createSignal(timeoutMs, options.signal, cleanup);
      const maxRedirects = this.params.getHttpConfig().selfHttp.maxRedirects ?? 0;
      const dispatch = (outbound: Request) => {
        const fetchInit: SelfFetchInit = {
          signal,
          redirect: 'manual',
          dispatcher: this.dispatcherProvider.get(
            new URL(outbound.url),
            target.mode,
            options.headersTimeout
          ),
        };
        return followSameOriginRedirects(outbound, fetchInit, maxRedirects);
      };

      const refresher = this.params.getCredentialRefresher?.();
      const refreshedAuthHeaders = refresher
        ? await this.resolveRefreshedAuthHeaders(refresher, path, timeoutMs, signal, cleanup)
        : undefined;
      // Built only once the refresher is done, even when it replaced nothing: the request's own
      // credential may have been replaced while it ran, and the call must carry what it holds now.
      request = this.createRequest(prepared, options, refreshedAuthHeaders);

      let followed = await dispatch(request);
      request = followed.request;
      response = followed.response;

      if (isAuthChallengeResponse(response) && !signal.aborted) {
        const retryAuthHeaders = await this.resolveRetryAuthHeaders(
          path,
          request,
          response,
          signal,
          cleanup
        );
        if (retryAuthHeaders) {
          // Nothing else reads this body, and undici holds the connection until it is drained.
          discardResponseBody(response);
          request = this.createRequest(prepared, options, retryAuthHeaders);
          response = undefined;
          this.logAttempt(request.method, true, target.mode);
          followed = await dispatch(request);
          request = followed.request;
          response = followed.response;
        }
      }

      if (options.rawResponse) {
        this.logHttpStatus(request, response, target.mode);
        return { fetchOptions, request, response };
      }

      const body = (await parseResponseBody(response)) as TResponseBody;

      if (!response.ok) {
        throw createHttpSelfFetchError(
          `Kibana self HTTP call failed: ${describeSelfCall(request, response)}`,
          request,
          response,
          body
        );
      }

      if (options.asResponse) {
        return { fetchOptions, request, response, body };
      }

      return body;
    } catch (error) {
      // A call that failed before it was built, such as one its credential refresher rejected, is
      // described by the request it would have sent.
      const failedRequest = request ?? this.createRequest(prepared, options);
      const selfError = isHttpSelfFetchError(error)
        ? error
        : createHttpSelfFetchError(
            `Kibana self HTTP call failed: ${describeSelfCall(
              failedRequest,
              response
            )}: ${describeErrorCause(error)}`,
            failedRequest,
            response,
            undefined,
            error
          );
      this.logFailure(selfError, target.mode);
      throw selfError;
    } finally {
      cleanup.forEach((clean) => clean());
    }
  }

  private logAttempt(targetMethod: string, isRetry: boolean, targetMode: SelfCallTargetMode): void {
    this.params.log.debug(() => 'Kibana scoped self HTTP call attempted', {
      labels: {
        self_http_source_method: this.request.route.method.toUpperCase(),
        self_http_source_route_template: this.request.route.path,
        self_http_target_method: targetMethod,
        self_http_target_mode: targetMode,
        self_http_retry: String(isRetry),
      },
    });
  }

  private logHttpStatus(
    request: Request,
    response: Response,
    targetMode: SelfCallTargetMode
  ): void {
    if (response.status < 500) {
      return;
    }
    this.writeFailureLog(
      'warn',
      createHttpSelfFetchError(
        `Kibana self HTTP call failed: ${describeSelfCall(request, response)}`,
        request,
        response
      ),
      targetMode
    );
  }

  private logFailure(error: HttpSelfFetchError, targetMode: SelfCallTargetMode): void {
    const statusCode = error.response?.status;
    if (statusCode === 304 || (statusCode !== undefined && statusCode >= 400 && statusCode < 500)) {
      return;
    }
    this.writeFailureLog(
      statusCode !== undefined && statusCode >= 500 ? 'warn' : 'error',
      error,
      targetMode
    );
  }

  private writeFailureLog(
    level: 'warn' | 'error',
    error: HttpSelfFetchError,
    targetMode: SelfCallTargetMode
  ): void {
    const statusCode = error.response?.status;
    const errorCode = getErrorCode(error);

    this.params.log[level]('Kibana scoped self HTTP call failed', {
      error: projectLoggedError(error),
      http: {
        request: { method: error.request.method },
        ...(statusCode !== undefined ? { response: { status_code: statusCode } } : {}),
      },
      labels: {
        self_http_target_method: error.request.method,
        self_http_target_mode: targetMode,
        self_http_target_origin: describeSelfCallOrigin(error.request),
        ...(statusCode !== undefined
          ? { self_http_status_class: `${Math.floor(statusCode / 100)}xx` }
          : {}),
        ...(errorCode ? { self_http_error_code: errorCode } : {}),
      },
    });
  }

  private validateRequestContext(targetMode: SelfCallTargetMode): void {
    if (this.request.headers[SELF_CALL_HEADER] !== undefined) {
      throw new Error(SELF_CALL_RECURSION_ERROR);
    }

    const { ssl } = this.params.getHttpConfig();
    if (ssl.enabled && ssl.requestCert && ssl.rejectUnauthorized && targetMode === 'local') {
      throw new Error(SELF_CALL_MTLS_ERROR);
    }
  }

  private prepareRequest<TRequestBody>(
    path: string,
    options: HttpSelfFetchOptions<TRequestBody>,
    baseUrl: URL
  ): PreparedSelfRequest {
    const method = options.method ?? 'GET';
    const url = this.createUrl(path, options, baseUrl);
    if (options.body !== undefined && options.rawBody !== undefined) {
      throw new Error('Invalid self HTTP options, body and rawBody are mutually exclusive.');
    }
    if (
      options.rawBody !== undefined &&
      options.rawBody !== null &&
      !isBufferedRawBody(options.rawBody)
    ) {
      throw new Error('Invalid self HTTP rawBody, only buffered body types are supported.');
    }
    if (options.rawBody !== undefined) {
      return { method, url, body: options.rawBody, isJsonBody: false };
    }
    return { method, url, ...serializeBody(options.body) };
  }

  private createRequest<TRequestBody>(
    prepared: PreparedSelfRequest,
    options: HttpSelfFetchOptions<TRequestBody>,
    overrideAuthHeaders?: AuthHeaders
  ): Request {
    const { method, url, body, isJsonBody } = prepared;
    const headers = this.createHeaders(options, overrideAuthHeaders);
    if (isJsonBody && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    return new Request(url, {
      method,
      headers,
      body,
    });
  }

  private createUrl<TRequestBody>(
    path: string,
    options: HttpSelfFetchOptions<TRequestBody>,
    baseUrl: URL
  ): URL {
    const pathname =
      options.prependBasePath === false ? path : `${this.getRequestBasePath()}${path}`;
    const url = new URL(pathname, baseUrl);

    if (url.origin !== baseUrl.origin) {
      throw new Error(
        `Invalid self HTTP path "${path}". Resolved URL origin must match Kibana's origin.`
      );
    }

    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value === undefined || value === null) {
          continue;
        }
        const values = Array.isArray(value) ? value : [value];
        values.forEach((entry) => url.searchParams.append(key, String(entry)));
      }
    }

    return url;
  }

  /** Picks `selfHttp.url`, then `publicBaseUrl`, then the local listener. */
  private resolveTarget(target?: 'local'): SelfCallTarget {
    const configuredUrl =
      target !== 'local' && this.params.target === 'auto'
        ? (this.params.getHttpConfig().selfHttp.url ?? this.params.basePath.publicBaseUrl)
        : undefined;
    if (configuredUrl) {
      return { mode: 'public', baseUrl: new URL(configuredUrl) };
    }
    return { mode: 'local', baseUrl: this.getLocalBaseUrl() };
  }

  private getRequestBasePath(): string {
    if (!this.request.isFakeRequest) {
      return this.request.basePath;
    }
    return `${this.params.basePath.serverBasePath}${getSpaceUrlPrefix(this.request.spaceId)}`;
  }

  private getLocalBaseUrl(): URL {
    const serverInfo = this.params.getServerInfo();
    if (serverInfo.protocol === 'socket') {
      throw new Error('Cannot call Kibana self HTTP APIs when the server protocol is "socket".');
    }

    const hostname =
      serverInfo.hostname === '0.0.0.0' || serverInfo.hostname === '::'
        ? 'localhost'
        : formatUrlHostname(serverInfo.hostname);

    return new URL(`${serverInfo.protocol}://${hostname}:${serverInfo.port}`);
  }

  private createHeaders<TRequestBody>(
    options: HttpSelfFetchOptions<TRequestBody>,
    overrideAuthHeaders?: AuthHeaders
  ): Headers {
    const headers = new Headers();

    const authHeaders = this.request.isFakeRequest
      ? getFakeRequestAuthHeaders(this.request)
      : this.params.authRequestHeaders.get(this.request);
    addHeaders(headers, this.withoutOwnClientAuthentication(authHeaders));
    if (options.forwardRequestHeaders) {
      addHeaders(headers, getForwardedRequestHeaders(this.request));
    }
    addHeaders(headers, options.headers);
    // Applied after the caller's headers so a refreshed credential wins over the one this request
    // was built from. The attestation is stamped below from whatever ends up here, so a refresh
    // re-derives it rather than carrying one bound to the credential it replaced.
    addHeaders(headers, overrideAuthHeaders);

    headers.delete('cookie');
    // Strip the internal-origin header from all self calls before optionally adding Core's marker below.
    headers.delete(X_ELASTIC_INTERNAL_ORIGIN_REQUEST);
    headers.set(KIBANA_VERSION_HEADER, this.params.kibanaVersion);
    headers.set(SELF_CALL_HEADER, 'true');
    headers.set('user-agent', `KibanaSelfHttpClient/${this.params.kibanaVersion}`);

    if (options.version) {
      headers.set(ELASTIC_HTTP_VERSION_HEADER, options.version);
    }

    if (options.access === 'internal') {
      headers.set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'Kibana');
    }

    const getAttestation = this.params.getUiamAttestationGetter?.();
    // Client authentication that survives stripping was relayed, and the receiver gives it priority.
    if (getAttestation && !headers.has(ES_CLIENT_AUTHENTICATION_HEADER)) {
      const attestation = getAttestation(this.request, headers.get('authorization'));
      if (attestation) {
        headers.set(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER, attestation);
      }
    }

    return headers;
  }

  private withoutOwnClientAuthentication(authHeaders?: AuthHeaders): AuthHeaders | undefined {
    const isOwnClientAuthentication = this.params.getOwnClientAuthenticationCheck?.();
    if (!authHeaders || !isOwnClientAuthentication) {
      return authHeaders;
    }

    const entries = Object.entries(authHeaders).flatMap(([name, value]) => {
      if (name.toLowerCase() !== ES_CLIENT_AUTHENTICATION_HEADER) {
        return [[name, value]];
      }
      const kept = (Array.isArray(value) ? value : [value]).filter(
        (entry) => !isOwnClientAuthentication(entry)
      );
      return kept.length ? [[name, kept]] : [];
    });

    return Object.fromEntries(entries) as AuthHeaders;
  }

  /**
   * Asks the registered refresher whether the credential must be replaced before the call is sent,
   * returning the headers the call must carry instead, or `undefined` to send it unchanged. Throws
   * the refresher's error when it rejects the call. A refresher that throws instead is treated as
   * broken and never fails the call: the credential it would have replaced may still be valid, and
   * an authentication-stage 401 is still recoverable afterwards.
   */
  private async resolveRefreshedAuthHeaders(
    refresher: HttpSelfCredentialRefresher,
    path: string,
    timeoutMs: number,
    signal: AbortSignal,
    cleanup: Array<() => void>
  ): Promise<AuthHeaders | undefined> {
    let result: HttpSelfCredentialRefresherResult;
    try {
      // Same reasoning as for the unauthorized error handler: racing the wait, not the refresh,
      // lets this caller give up on abort without cancelling a mint others are waiting on.
      result = await Promise.race([
        Promise.resolve(
          refresher({ request: this.request, path, timeoutMs }, credentialRefresherToolkit)
        ),
        abortRejection(signal, cleanup),
      ]);
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      this.params.log.warn(
        `Kibana self HTTP call could not refresh its credential before sending: ${
          (error as Error).message
        }`
      );
      return undefined;
    }

    if (result.type === 'reject') {
      throw result.error;
    }

    if (result.type !== 'replace' || signal.aborted) {
      return undefined;
    }

    return this.sanitizeOverrideAuthHeaders(result.authHeaders, 'credential refresher');
  }

  /**
   * Asks the registered handler whether this authentication-stage 401 can be recovered, returning
   * the headers the replay must carry, or `undefined` to surface the 401 unchanged.
   */
  private async resolveRetryAuthHeaders(
    path: string,
    sentRequest: Request,
    response: Response,
    signal: AbortSignal,
    cleanup: Array<() => void>
  ): Promise<AuthHeaders | undefined> {
    const handler = this.params.getUnauthorizedErrorHandler?.();
    if (!handler) {
      return undefined;
    }

    let result: HttpSelfUnauthorizedErrorHandlerResult;
    try {
      // The handler typically waits on a shared, single-flight credential exchange. Racing the
      // wait — rather than the exchange — lets this caller give up on abort without cancelling the
      // mint for everyone else waiting on it.
      result = await Promise.race([
        Promise.resolve(
          handler(
            { request: this.request, path, responseHeaders: response.headers },
            selfUnauthorizedToolkit
          )
        ),
        abortRejection(signal, cleanup),
      ]);
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      this.params.log.warn(
        `Kibana self HTTP call could not refresh its credential: ${(error as Error).message}`
      );
      return undefined;
    }

    if (result.type !== 'retry' || signal.aborted) {
      return undefined;
    }

    const retryAuthHeaders = this.sanitizeOverrideAuthHeaders(
      result.authHeaders,
      'unauthorized error handler'
    );
    // Replaying with the credential that was just rejected can only fail the same way. Refresh
    // registries commonly reuse a very recently minted token, so this is a real case, not a
    // theoretical one.
    return retryAuthHeaders && !headersAlreadySent(sentRequest.headers, retryAuthHeaders)
      ? retryAuthHeaders
      : undefined;
  }

  private sanitizeOverrideAuthHeaders(
    authHeaders: AuthHeaders,
    source: 'credential refresher' | 'unauthorized error handler'
  ): AuthHeaders | undefined {
    const entries = Object.entries(authHeaders).filter(([name]) => {
      if (isRetryOverridableHeader(name)) {
        return true;
      }
      this.params.log.warn(`Ignoring header [${name}] returned by the Kibana self HTTP ${source}.`);
      return false;
    });

    return entries.length ? (Object.fromEntries(entries) as AuthHeaders) : undefined;
  }

  private createSignal(
    timeoutMs: number,
    callerSignal: AbortSignal | null | undefined,
    cleanup: Array<() => void>
  ): AbortSignal {
    const controller = new AbortController();
    const abort = () => {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    };

    const timeoutId = setTimeout(abort, timeoutMs);
    cleanup.push(() => clearTimeout(timeoutId));

    const requestAbortSubscription = this.request.events.aborted$.subscribe(abort);
    cleanup.push(() => requestAbortSubscription.unsubscribe());

    if (callerSignal) {
      if (callerSignal.aborted) {
        abort();
      } else {
        callerSignal.addEventListener('abort', abort, { once: true });
        cleanup.push(() => callerSignal.removeEventListener('abort', abort));
      }
    }

    return controller.signal;
  }
}

const credentialRefresherToolkit: HttpSelfCredentialRefresherToolkit = {
  notHandled: () => ({ type: 'notHandled' }),
  replace: ({ authHeaders }) => ({ type: 'replace', authHeaders }),
  reject: ({ error }) => ({ type: 'reject', error }),
};

const selfUnauthorizedToolkit: HttpSelfUnauthorizedErrorHandlerToolkit = {
  notHandled: () => ({ type: 'notHandled' }),
  retry: ({ authHeaders }) => ({ type: 'retry', authHeaders }),
};

/**
 * Core-owned headers a retry overlay must not be able to set. Deliberately narrower than
 * {@link isProtectedHeader}: overriding `authorization` is the whole point of a retry. The UIAM
 * shared secret headers are denied outright: only the request's own auth headers may supply them.
 */
const isRetryOverridableHeader = (name: string): boolean => {
  const lowerName = name.toLowerCase();
  return !(
    lowerName === 'cookie' ||
    lowerName === 'host' ||
    lowerName === ES_CLIENT_AUTHENTICATION_HEADER ||
    lowerName === ES_SECONDARY_CLIENT_AUTHENTICATION_HEADER ||
    // Core stamps this from the credential it is about to send, after the overlay is applied, so a
    // handler-supplied value would only ever be overwritten.
    lowerName === UIAM_INTERNAL_CALLER_ATTESTATION_HEADER ||
    lowerName.startsWith('kbn-') ||
    lowerName === SELF_CALL_HEADER ||
    lowerName.startsWith('x-elastic-internal-')
  );
};

const isAuthChallengeResponse = (response: Response): boolean =>
  response.status === 401 && response.headers.has(SELF_CALL_AUTH_CHALLENGE_HEADER);

const headersAlreadySent = (sent: Headers, overlay: AuthHeaders): boolean =>
  Object.entries(overlay).every(([name, value]) => {
    const sentValue = sent.get(name);
    return Array.isArray(value) ? sentValue === value.join(', ') : sentValue === value;
  });

/**
 * Rejects when the call is aborted. The listener is removed through `cleanup` so a resolved call
 * does not leave the promise pending on a long-lived signal.
 */
const abortRejection = (signal: AbortSignal, cleanup: Array<() => void>): Promise<never> =>
  new Promise<never>((_resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('The Kibana self HTTP call was aborted.'));
      return;
    }
    const onAbort = () =>
      reject(signal.reason ?? new Error('The Kibana self HTTP call was aborted.'));
    signal.addEventListener('abort', onAbort, { once: true });
    cleanup.push(() => signal.removeEventListener('abort', onAbort));
  });

const HTTP_SELF_FETCH_ERROR = Symbol('HttpSelfFetchError');

const createHttpSelfFetchError = <TResponseBody>(
  message: string,
  request: Request,
  response?: Response,
  body?: TResponseBody,
  cause?: unknown
): HttpSelfFetchError<TResponseBody> => {
  const error = new Error(
    message,
    cause === undefined ? undefined : { cause }
  ) as HttpSelfFetchError<TResponseBody>;
  error.name = 'HttpSelfFetchError';
  Object.defineProperties(error, {
    [HTTP_SELF_FETCH_ERROR]: { value: true },
    request: { value: request, enumerable: true },
    response: { value: response, enumerable: true },
    body: { value: body, enumerable: true },
  });
  return error;
};

const isHttpSelfFetchError = (error: unknown): error is HttpSelfFetchError => {
  return (
    error instanceof Error &&
    HTTP_SELF_FETCH_ERROR in error &&
    'request' in error &&
    error.request instanceof Request
  );
};

const describeSelfCallOrigin = (request: Request): string => new URL(request.url).origin;

const describeSelfCall = (request: Request, response?: Response): string => {
  const target = `${request.method} ${describeSelfCallOrigin(request)}`;
  return response ? `${target} → ${response.status}` : target;
};

const describeErrorCause = (error: unknown): string => {
  const coded = findCodedError(error);
  if (coded) {
    return coded.message && coded.message !== coded.code
      ? `${coded.code}: ${coded.message}`
      : coded.code;
  }
  if (
    getErrorName(error) === 'SyntaxError' ||
    getErrorName(getErrorCause(error)) === 'SyntaxError'
  ) {
    return 'invalid JSON response body';
  }
  return getErrorName(error) ?? 'unknown error';
};

const getErrorName = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return undefined;
  }
  return typeof error.name === 'string' ? error.name : undefined;
};

const getErrorCause = (error: unknown): unknown => {
  return typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined;
};

const findCodedError = (error: unknown): { code: string; message: string } | undefined => {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if ('code' in current && typeof current.code === 'string') {
      return { code: current.code, message: current.message };
    }
    current = current.cause;
  }
  return undefined;
};

const getErrorCode = (error: unknown): string | undefined => findCodedError(error)?.code;

interface LoggedErrorProjection {
  name: string;
  message?: string;
  code?: string;
  cause?: LoggedErrorProjection;
}

const projectLoggedError = (error: Error, depth = 0): LoggedErrorProjection => {
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  const cause =
    depth < 3 && error.cause instanceof Error
      ? projectLoggedError(error.cause, depth + 1)
      : undefined;
  const includeMessage = HTTP_SELF_FETCH_ERROR in error || code !== undefined;
  return {
    name: error.name,
    ...(includeMessage ? { message: error.message } : {}),
    ...(code ? { code } : {}),
    ...(cause ? { cause } : {}),
  };
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const discardResponseBody = (response: Response): void => {
  void response.body?.cancel();
};

// Fetch: 301/302 rewrite POST to GET; 303 rewrites every method except GET/HEAD.
const redirectUsesGet = (method: string, status: number): boolean => {
  if (status === 303) {
    return method !== 'GET' && method !== 'HEAD';
  }
  return (status === 301 || status === 302) && method === 'POST';
};

const headersWithoutBodyMetadata = (headers: Headers): Headers => {
  const next = new Headers(headers);
  next.delete('content-encoding');
  next.delete('content-language');
  next.delete('content-length');
  next.delete('content-location');
  next.delete('content-type');
  next.delete('transfer-encoding');
  return next;
};

const followSameOriginRedirects = async (
  initialRequest: Request,
  fetchInit: SelfFetchInit,
  maxRedirects: number
): Promise<{ request: Request; response: Response }> => {
  const origin = new URL(initialRequest.url).origin;
  const visited = new Set<string>();
  let currentRequest = initialRequest;
  let hops = 0;
  let response = await fetchRedirectHop(currentRequest, fetchInit, visited);

  while (REDIRECT_STATUSES.has(response.status)) {
    if (hops >= maxRedirects) {
      discardResponseBody(response);
      throw createHttpSelfFetchError(
        maxRedirects === 0
          ? `Kibana self HTTP call received a redirect (${response.status}) but server.selfHttp.maxRedirects is 0.`
          : `Kibana self HTTP call exceeded server.selfHttp.maxRedirects (${maxRedirects}).`,
        currentRequest,
        response
      );
    }

    const location = response.headers.get('location');
    if (!location) {
      discardResponseBody(response);
      throw createHttpSelfFetchError(
        'Kibana self HTTP call received a redirect without a Location header.',
        currentRequest,
        response
      );
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentRequest.url);
    } catch {
      discardResponseBody(response);
      throw createHttpSelfFetchError(
        'Kibana self HTTP call received a redirect with an invalid Location header.',
        currentRequest,
        response
      );
    }
    if (nextUrl.origin !== origin) {
      discardResponseBody(response);
      throw createHttpSelfFetchError(
        'Kibana self HTTP call refused a cross-origin redirect.',
        currentRequest,
        response
      );
    }

    hops += 1;
    discardResponseBody(response);

    if (redirectUsesGet(currentRequest.method, response.status)) {
      currentRequest = new Request(nextUrl, {
        method: 'GET',
        headers: headersWithoutBodyMetadata(currentRequest.headers),
      });
    } else {
      currentRequest = new Request(nextUrl, currentRequest);
    }

    response = await fetchRedirectHop(currentRequest, fetchInit, visited);
  }

  return { request: currentRequest, response };
};

const fetchRedirectHop = async (
  currentRequest: Request,
  fetchInit: SelfFetchInit,
  visited: Set<string>
): Promise<Response> => {
  const visitKey = `${currentRequest.method}:${currentRequest.url}`;
  if (visited.has(visitKey)) {
    throw createHttpSelfFetchError(
      'Kibana self HTTP call detected a redirect loop.',
      currentRequest
    );
  }
  visited.add(visitKey);
  return fetch(currentRequest.clone(), fetchInit);
};

/** Bracket bare IPv6 hosts so `new URL` accepts listener addresses such as `::1`. */
const formatUrlHostname = (hostname: string): string => {
  if (hostname.includes(':') && !hostname.startsWith('[')) {
    return `[${hostname}]`;
  }
  return hostname;
};

const validateFetchArguments = <TRequestBody>(
  path: string,
  options: HttpSelfFetchOptions<TRequestBody>
) => {
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
    throw new Error(
      `Invalid self HTTP path "${path}". Use a Kibana-relative absolute path such as "/api/status".`
    );
  }

  if (options.rawResponse && !options.asResponse) {
    throw new Error('Invalid self HTTP options, rawResponse = true requires asResponse = true.');
  }

  if (
    options.headersTimeout !== undefined &&
    (!Number.isInteger(options.headersTimeout) || options.headersTimeout < 0)
  ) {
    throw new Error(
      'Invalid self HTTP options, headersTimeout must be a positive integer or zero.'
    );
  }

  const invalidHeaders = Object.keys(options.headers ?? {}).filter(isProtectedHeader);

  if (invalidHeaders.length) {
    throw new Error(
      `Invalid self HTTP headers, protected headers are not allowed: [${invalidHeaders.join(',')}]`
    );
  }
};

const isForwardableRequestHeader = (name: string): boolean => {
  const normalizedName = name.toLowerCase();
  return !isProtectedHeader(normalizedName) && FORWARDED_REQUEST_HEADER_NAMES.has(normalizedName);
};

const getFakeRequestAuthHeaders = (request: KibanaRequest): AuthHeaders | undefined => {
  const { authorization } = request.headers;
  return authorization === undefined ? undefined : { authorization };
};

const getForwardedRequestHeaders = (request: KibanaRequest): HttpSelfFetchHeaders => {
  return Object.fromEntries(
    Object.entries(request.headers).filter(
      ([name, value]) => value !== undefined && isForwardableRequestHeader(name)
    )
  ) as HttpSelfFetchHeaders;
};

const isProtectedHeader = (name: string) => {
  const lowerName = name.toLowerCase();
  return (
    lowerName === 'authorization' ||
    lowerName === 'cookie' ||
    lowerName === 'host' ||
    // Derived from the credential on each attempt, so a caller-supplied value would be stale the
    // moment that credential is refreshed. Matched explicitly rather than by an `x-kbn-` prefix,
    // which would also capture the forwardable `x-kbn-context`.
    lowerName === UIAM_INTERNAL_CALLER_ATTESTATION_HEADER ||
    // The UIAM shared secret belongs to whatever authenticated the request, so the only legitimate
    // source is the request's own auth headers. A caller must not be able to name its own.
    lowerName === ES_CLIENT_AUTHENTICATION_HEADER ||
    lowerName === ES_SECONDARY_CLIENT_AUTHENTICATION_HEADER ||
    lowerName.startsWith('kbn-') ||
    lowerName === SELF_CALL_HEADER ||
    lowerName.startsWith('x-elastic-internal-')
  );
};

const addHeaders = (
  headers: Headers,
  values: AuthHeaders | HttpSelfFetchHeaders | undefined
): void => {
  if (!values) {
    return;
  }

  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      value.forEach((entry) => headers.append(name, entry));
    } else {
      headers.set(name, value);
    }
  }
};

const isBufferedRawBody = (body: unknown): boolean =>
  body instanceof FormData ||
  body instanceof Blob ||
  body instanceof URLSearchParams ||
  body instanceof ArrayBuffer ||
  ArrayBuffer.isView(body);

const serializeBody = <TRequestBody>(
  body: HttpSelfFetchOptions<TRequestBody>['body']
): Pick<PreparedSelfRequest, 'body' | 'isJsonBody'> => {
  if (body === undefined) {
    return { body: undefined, isJsonBody: false };
  }

  if (body === null) {
    return { body: null, isJsonBody: false };
  }

  if (typeof body === 'string') {
    return { body, isJsonBody: false };
  }

  return { body: JSON.stringify(body), isJsonBody: true };
};

const parseResponseBody = async (response: Response): Promise<unknown> => {
  const contentType = response.headers.get('content-type') ?? '';

  if (JSON_CONTENT.test(contentType)) {
    return await response.json();
  }

  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
