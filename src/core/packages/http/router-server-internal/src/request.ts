/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Socket } from 'net';
import { URL } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { inspect } from 'util';
import type { Request, RouteOptions } from '@hapi/hapi';
import { fromEvent, NEVER } from 'rxjs';
import { shareReplay, first, filter } from 'rxjs';
import type { RecursiveReadonly } from '@kbn/utility-types';
import { deepFreeze } from '@kbn/std';
import type {
  KibanaRequest,
  Headers,
  RouteMethod,
  validBodyOutput,
  IKibanaSocket,
  RouteValidatorFullConfigRequest,
  KibanaRequestRoute,
  KibanaRequestEvents,
  KibanaRequestAuth,
  KibanaRequestState,
  KibanaRouteOptions,
  KibanaRequestRouteOptions,
  RawRequest,
  FakeRawRequest,
  HttpProtocol,
  RouteSecurityGetter,
  RouteSecurity,
  RequestTiming,
} from '@kbn/core-http-server';
import { type SpaceId, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import {
  ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';
import { RouteValidator } from './validator';
import {
  RequestValidationFailure,
  type RequestValidationSource,
} from './request_validation_failure';
import { isSafeMethod } from './route';
import { KibanaSocket, resolveRawSocket } from './socket';
import { patchRequest } from './patch_requests';
import { RequestTimingImpl } from './timing';

// patching at module load
patchRequest();

const requestSymbol = Symbol('request');

interface RequestCache {
  id?: string;
  uuid?: string;
  hasRawSocket?: boolean;
  rawSocket?: Socket;
  serverTiming?: RequestTiming;
  headers?: Headers;
  headerCount?: number;
  hapiRoute?: RawRequest['route'];
  routePath?: string;
  routeMethod?: string;
  socketTimeout?: number;
  routeSecurity?: RecursiveReadonly<RouteSecurity>;
  route?: RecursiveReadonly<KibanaRequestRoute<RouteMethod>>;
  events?: KibanaRequestEvents;
}

const requestCache = new WeakMap<Request, RequestCache>();

const areHeadersUnchanged = (
  cached: Headers,
  cachedCount: number,
  raw: Record<string, unknown> | undefined
): boolean => {
  if (!raw) {
    return false;
  }
  const keys = Object.keys(raw);
  if (keys.length !== cachedCount) {
    return false;
  }
  for (const key of keys) {
    const value = raw[key];
    // An `undefined` value can't prove the key exists in the cached copy, so treat it as a change.
    if (value === undefined || (cached as Record<string, unknown>)[key] !== value) {
      return false;
    }
  }
  return true;
};

const isRouteSecurityGetter = (
  security?: RouteSecurityGetter | RecursiveReadonly<RouteSecurity>
): security is RouteSecurityGetter => {
  return typeof security === 'function';
};

/**
 * Core internal implementation of {@link KibanaRequest}
 * @internal
 * @remarks Only publicly exposed for consumers that need to forge requests using {@link CoreKibanaRequest.from}.
 *          All other usages should import and use the {@link KibanaRequest} interface instead.
 */
export class CoreKibanaRequest<
  Params = unknown,
  Query = unknown,
  Body = unknown,
  Method extends RouteMethod = any,
> implements KibanaRequest<Params, Query, Body, Method> {
  /**
   * Creates a fresh request facade backed by a per-request cache for stable/expensive
   * fields (socket, serverTiming, frozen headers, frozen route, and shared event streams).
   * Non-real requests fall back to the uncached {@link CoreKibanaRequest.from} path.
   * @internal
   */
  public static fromCached<P = unknown, Q = unknown, B = unknown>(
    req: Request,
    routeSchemas?: RouteValidator<P, Q, B> | RouteValidatorFullConfigRequest<P, Q, B>
  ): CoreKibanaRequest<P, Q, B> {
    if (!isRealRawRequest(req)) {
      return CoreKibanaRequest.from(req, routeSchemas);
    }

    const requestParts = CoreKibanaRequest.resolveRequestParts(req, routeSchemas);
    let cache = requestCache.get(req);
    if (cache === undefined) {
      cache = {};
      requestCache.set(req, cache);
    }

    return new CoreKibanaRequest<P, Q, B>(
      req,
      requestParts.params,
      requestParts.query,
      requestParts.body,
      true,
      cache
    );
  }

  /**
   * Factory for creating requests. Validates the request before creating an
   * instance of a KibanaRequest.
   * @internal
   */
  public static from<P, Q, B>(
    req: RawRequest,
    routeSchemas:
      | RouteValidator<P, Q, B>
      | RouteValidatorFullConfigRequest<P, Q, B>
      | undefined = undefined,
    withoutSecretHeaders: boolean = true
  ) {
    const requestParts = CoreKibanaRequest.resolveRequestParts(req, routeSchemas);
    return new CoreKibanaRequest(
      req,
      requestParts.params,
      requestParts.query,
      requestParts.body,
      withoutSecretHeaders
    );
  }

  private static resolveRequestParts<P, Q, B>(
    req: RawRequest,
    routeSchemas?: RouteValidator<P, Q, B> | RouteValidatorFullConfigRequest<P, Q, B>
  ): { params: P; query: Q; body: B } {
    if (routeSchemas === undefined || isFakeRawRequest(req)) {
      return { query: {} as Q, params: {} as P, body: {} as B };
    }
    const routeValidator = RouteValidator.from<P, Q, B>(routeSchemas);
    const rawParts = sanitizeRequest(req);
    return CoreKibanaRequest.validate(rawParts, routeValidator);
  }

  /**
   * Validates the different parts of a request based on the schemas defined for
   * the route. Builds up the actual params, query and body object that will be
   * received in the route handler.
   * @internal
   */
  private static validate<P, Q, B>(
    raw: { params: unknown; query: unknown; body: unknown },
    routeValidator: RouteValidator<P, Q, B>
  ): {
    params: P;
    query: Q;
    body: B;
  } {
    const params = validateRequestPart(
      () => routeValidator.getParams(raw.params, 'request params'),
      'params'
    );
    const query = validateRequestPart(
      () => routeValidator.getQuery(raw.query, 'request query'),
      'query'
    );
    const body = validateRequestPart(
      () => routeValidator.getBody(raw.body, 'request body'),
      'body'
    );
    return { query, params, body };
  }

  /** {@inheritDoc KibanaRequest.id} */
  public readonly id: string;
  /** {@inheritDoc KibanaRequest.uuid} */
  public readonly uuid: string;
  /** {@inheritDoc KibanaRequest.url} */
  public readonly url: URL;
  /** {@inheritDoc KibanaRequest.route} */
  public readonly route: RecursiveReadonly<KibanaRequestRoute<Method>>;
  /** {@inheritDoc KibanaRequest.headers} */
  public readonly headers: Headers;
  /** {@inheritDoc KibanaRequest.isSystemRequest} */
  public readonly isSystemRequest: boolean;
  /** {@inheritDoc KibanaRequest.socket} */
  public readonly socket: IKibanaSocket;
  /** {@inheritDoc KibanaRequest.events} */
  public readonly events: KibanaRequestEvents;
  /** {@inheritDoc KibanaRequest.auth} */
  public readonly auth: KibanaRequestAuth;
  /** {@inheritDoc KibanaRequest.isFakeRequest} */
  public readonly isFakeRequest: boolean;
  /** {@inheritDoc KibanaRequest.isInternalApiRequest} */
  public readonly isInternalApiRequest: boolean;
  /** {@inheritDoc KibanaRequest.rewrittenUrl} */
  public readonly rewrittenUrl?: URL;
  /** {@inheritDoc KibanaRequest.httpVersion} */
  public readonly httpVersion: string;
  /** {@inheritDoc KibanaRequest.apiVersion} */
  public readonly apiVersion: undefined;
  /** {@inheritDoc KibanaRequest.protocol} */
  public readonly protocol: HttpProtocol;
  /** {@inheritDoc KibanaRequest.authzResult} */
  public readonly authzResult?: Record<string, boolean>;
  /** {@inheritDoc KibanaRequest.spaceId} */
  public readonly spaceId: SpaceId;
  /** {@inheritDoc KibanaRequest.basePath} */
  public readonly basePath: string;
  /** {@inheritDoc KibanaRequest.timing} */
  public readonly serverTiming: RequestTiming;

  /** @internal */
  protected readonly [requestSymbol]!: Request;

  constructor(
    request: RawRequest,
    public readonly params: Params,
    public readonly query: Query,
    public readonly body: Body,
    // @ts-expect-error we will use this flag as soon as http request proxy is supported in the core
    // until that time we have to expose all the headers
    private readonly withoutSecretHeaders: boolean,
    // Ephemeral empty object for uncached `from()` calls; WeakMap-backed for `fromCached()`.
    cache: RequestCache = {}
  ) {
    // The `requestId` and `requestUuid` properties will not be populated for requests that are 'faked' by internal systems that leverage
    // KibanaRequest in conjunction with scoped Elasticsearch and SavedObjectsClient in order to pass credentials.
    // In these cases, the ids default to a newly generated UUID.
    const appState = request.app as KibanaRequestState | undefined;
    const isRealReq = isRealRawRequest(request);

    // Initialize timing state if not present
    if (appState && !appState.timingState) {
      appState.timingState = { events: [] };
    }

    if (appState?.requestId !== undefined) {
      this.id = appState.requestId;
    } else {
      cache.id ??= uuidv4();
      this.id = cache.id;
    }
    if (appState?.requestUuid !== undefined) {
      this.uuid = appState.requestUuid;
    } else {
      cache.uuid ??= uuidv4();
      this.uuid = cache.uuid;
    }
    // Real Hapi requests carry spaceId on app state (set by Core's onRequest handler).
    // FakeRawRequests carry it as a top-level field.
    this.spaceId = (request as FakeRawRequest).spaceId ?? appState?.spaceId ?? DEFAULT_SPACE_ID;
    this.basePath = appState?.basePath ?? '';
    this.rewrittenUrl = appState?.rewrittenUrl;
    this.authzResult = appState?.authzResult;
    cache.serverTiming ??= new RequestTimingImpl(appState?.timingState ?? { events: [] });
    this.serverTiming = cache.serverTiming;
    this.injectHostInfo(request);

    this.url = request.url ?? new URL('https://fake-request/url');
    this.headers = this.resolveHeaders(request, isRealReq, cache);
    this.isSystemRequest = this.headers['kbn-system-request'] === 'true';
    this.isFakeRequest = !isRealReq;
    // set to false if elasticInternalOrigin is explicitly set to false
    // otherwise check for the header or the query param
    this.isInternalApiRequest =
      this.url?.searchParams?.get(ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM) === 'false'
        ? false
        : X_ELASTIC_INTERNAL_ORIGIN_REQUEST in this.headers ||
          this.url?.searchParams?.has(ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM);

    // prevent Symbol exposure via Object.getOwnPropertySymbols()
    Object.defineProperty(this, requestSymbol, {
      value: request,
      enumerable: false,
    });

    this.httpVersion = isRealReq ? getHttpVersionFromRequest(request) : '1.0';
    this.apiVersion = undefined;
    this.protocol = getProtocolFromHttpVersion(this.httpVersion);

    this.route = this.resolveRoute(request, isRealReq, cache);
    if (isRealReq) {
      if (!cache.hasRawSocket) {
        cache.rawSocket = resolveRawSocket(request.raw.req);
        cache.hasRawSocket = true;
      }
      this.socket = new KibanaSocket(cache.rawSocket);
    } else {
      this.socket = KibanaSocket.getFakeSocket();
    }

    cache.events ??= this.getEvents(request, isRealReq);
    this.events = {
      aborted$: cache.events.aborted$,
      completed$: cache.events.completed$,
    };

    this.auth = {
      // missing in fakeRequests, so we cast to false
      isAuthenticated: request.auth?.isAuthenticated ?? false,
    };
  }

  /**
   * Hapi does not officially support HTTP2 at the moment.
   * - On HTTP/2 the 'Host:' header is replaced by ':authority:'.
   * - Thus, for HTTP/2 requests, Hapi's request.url getter defaults to using
   *   the server host information to build the full URL.
   * - If we configure Kibana to use a "bare" IPv6 host (without square brackets),
   *   this causes Hapi's request.url getter to try to build ambiguous invalid URLs.
   *
   * Note that an IPv6 address like 2001:db8::1:8080 would be ambiguous,
   * as 8080 could be interpreted as the last segment of the IP address rather than the port.
   *
   * This method alters the original Hapi Request object,
   * injecting the missing 'Host:' header if the ':authority:' information is present (i.e. HTTP/2 request).
   * This way, the URL is no longer built using server host information,
   * which causes https://github.com/elastic/kibana/issues/236380 when using IPv6 server.host
   *
   * TODO remove this when https://github.com/hapijs/hapi/issues/4560 is addressed
   * @param request the request to 'decorate'
   */
  injectHostInfo(request: RawRequest) {
    const r = request as RawRequest & { info: Record<string, any> };
    if (typeof r.info === 'object' && !r.info.host && r.headers[':authority']) {
      r.info.host = r.headers[':authority'];
    }
  }

  toString() {
    return `[CoreKibanaRequest id="${this.id}" method="${this.route.method}" url="${this.url}" fake="${this.isFakeRequest}" system="${this.isSystemRequest}" api="${this.isInternalApiRequest}"]`;
  }

  toJSON() {
    return {
      id: this.id,
      uuid: this.uuid,
      url: `${this.url}`,
      isFakeRequest: this.isFakeRequest,
      isSystemRequest: this.isSystemRequest,
      isInternalApiRequest: this.isInternalApiRequest,
      auth: {
        isAuthenticated: this.auth.isAuthenticated,
      },
      route: this.route,
      authzResult: this.authzResult,
      apiVersion: this.apiVersion,
    };
  }

  [inspect.custom]() {
    return this.toJSON();
  }

  private resolveHeaders(request: RawRequest, isRealReq: boolean, cache: RequestCache): Headers {
    if (!isRealReq) {
      return request.headers as unknown as Headers;
    }

    // Note: `withoutSecretHeaders` is currently unused; if implemented later, cache per visibility.
    const rawHeaders = request.headers as Record<string, unknown> | undefined;
    if (
      cache.headers !== undefined &&
      cache.headerCount !== undefined &&
      areHeadersUnchanged(cache.headers, cache.headerCount, rawHeaders)
    ) {
      return cache.headers;
    }

    const frozenHeaders = deepFreeze({ ...request.headers }) as unknown as Headers;
    cache.headers = frozenHeaders;
    cache.headerCount = Object.keys(frozenHeaders).length;
    return frozenHeaders;
  }

  private resolveRoute(
    request: RawRequest,
    isRealReq: boolean,
    cache: RequestCache
  ): RecursiveReadonly<KibanaRequestRoute<Method>> {
    const securityConfig = ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)
      ?.security;
    const currentSecurity = isRouteSecurityGetter(securityConfig)
      ? securityConfig(request)
      : securityConfig;
    const socketTimeout = isRealReq ? (request as Request).raw.req.socket?.timeout : undefined;

    if (
      cache.route !== undefined &&
      cache.hapiRoute === request.route &&
      cache.routePath === request.path &&
      cache.routeMethod === request.method &&
      cache.socketTimeout === socketTimeout &&
      cache.routeSecurity === currentSecurity
    ) {
      return cache.route as RecursiveReadonly<KibanaRequestRoute<Method>>;
    }

    const route = deepFreeze(this.getRouteInfo(request, isRealReq, socketTimeout, currentSecurity));
    cache.hapiRoute = request.route;
    cache.routePath = request.path;
    cache.routeMethod = request.method;
    cache.socketTimeout = socketTimeout;
    cache.routeSecurity = currentSecurity;
    cache.route = route;
    return route;
  }

  private getEvents(request: RawRequest, isRealReq: boolean): KibanaRequestEvents {
    if (!isRealReq) {
      return {
        aborted$: NEVER,
        completed$: NEVER,
      };
    }

    const realReq = request as Request;
    const completed$ = fromEvent<void>(realReq.raw.res, 'close').pipe(shareReplay(1), first());
    // the response's underlying connection was terminated prematurely
    const aborted$ = completed$.pipe(filter(() => !isCompleted(realReq)));

    // Every facade of this request exposes these instances, so freeze them like the shared headers and route.
    return {
      aborted$: Object.freeze(aborted$),
      completed$: Object.freeze(completed$),
    };
  }

  private getRouteInfo(
    request: RawRequest,
    isRealReq: boolean,
    socketTimeout: number | undefined,
    resolvedSecurity: RouteSecurity | RecursiveReadonly<RouteSecurity> | undefined
  ): KibanaRequestRoute<Method> {
    const method = (request.method as Method) ?? 'get';
    const {
      parse,
      maxBytes,
      allow,
      output,
      timeout: payloadTimeout,
    } = request.route?.settings?.payload || {};

    // the socket is undefined when using @hapi/shot, or when a "fake request" is used
    const routePath = isRealReq ? (request as Request).route.path : undefined;

    const excludeFromRateLimiter = this.isExcludedFromRateLimiter(request);
    const httpResponseLogLevel = this.getHttpResponseLogLevel(request);
    const csp = ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)?.csp;
    const options = {
      ...(excludeFromRateLimiter != null ? { excludeFromRateLimiter } : undefined),
      ...(httpResponseLogLevel != null ? { httpResponseLogLevel } : undefined),
      ...(csp != null ? { csp } : undefined),
      authRequired: this.getAuthRequired(request),
      // TypeScript note: Casting to `RouterOptions` to fix the following error:
      //
      //     Property 'app' does not exist on type 'RouteSettings'
      //
      // In @types/hapi__hapi v18, `request.route.settings` is of type
      // `RouteSettings`, which doesn't have an `app` property. I think this is
      // a mistake. In v19, the `RouteSettings` interface does have an `app`
      // property.
      xsrfRequired:
        ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)?.xsrfRequired ??
        true, // some places in LP call KibanaRequest.from(request) manually. remove fallback to true before v8
      deprecated: ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)
        ?.deprecated,
      access: this.getAccess(request),
      tags: request.route?.settings?.tags || [],
      security: resolvedSecurity,
      timeout: {
        payload: payloadTimeout,
        idleSocket: socketTimeout === 0 ? undefined : socketTimeout,
      },
      body: isSafeMethod(method)
        ? undefined
        : {
            parse,
            maxBytes,
            accepts: allow,
            output: output as (typeof validBodyOutput)[number], // We do not support all the HAPI-supported outputs and TS complains
          },
    } as unknown as KibanaRequestRouteOptions<Method>; // TS does not understand this is OK so I'm enforced to do this enforced casting

    return {
      path: request.path ?? '/',
      routePath,
      method,
      options,
    };
  }

  /** set route access to internal if not declared */
  private getAccess(request: RawRequest): 'internal' | 'public' {
    return (
      ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)?.access ?? 'internal'
    );
  }

  private getAuthRequired(request: RawRequest): boolean | 'optional' {
    if (isFakeRawRequest(request)) {
      return true;
    }

    const authOptions = request.route.settings.auth;
    if (typeof authOptions === 'object') {
      // 'try' is used in the legacy platform
      if (authOptions.mode === 'optional' || authOptions.mode === 'try') {
        return 'optional';
      }
      if (authOptions.mode === 'required') {
        return true;
      }
    }

    // legacy platform routes
    if (authOptions === undefined) {
      return true;
    }

    // @ts-expect-error According to @types/hapi__hapi, `route.settings` should be of type `RouteSettings`, but it seems that it's actually `RouteOptions` (https://github.com/hapijs/hapi/blob/v18.4.2/lib/route.js#L139)
    if (authOptions === false) {
      return false;
    }
    throw new Error(
      `unexpected authentication options: ${JSON.stringify(authOptions)} for route: ${
        this.url.pathname
      }${this.url.search}`
    );
  }

  private isExcludedFromRateLimiter(request: RawRequest): boolean | undefined {
    return ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)
      ?.excludeFromRateLimiter;
  }

  private getHttpResponseLogLevel(request: RawRequest): 'info' | undefined {
    return ((request.route?.settings as RouteOptions)?.app as KibanaRouteOptions)
      ?.httpResponseLogLevel;
  }
}

function validateRequestPart<T>(validate: () => T, source: RequestValidationSource): T {
  try {
    return validate();
  } catch (error) {
    throw new RequestValidationFailure(
      error instanceof Error ? error.message : String(error),
      source,
      getRawValidationError(error)
    );
  }
}

function getRawValidationError(error: unknown): unknown {
  if (
    error instanceof Error &&
    'cause' in error &&
    error.cause instanceof Error &&
    'rawError' in error.cause
  ) {
    return error.cause.rawError;
  }
  return error;
}

/**
 * Returns underlying Hapi Request
 * @internal
 */
export const ensureRawRequest = (request: KibanaRequest | Request) =>
  isKibanaRequest(request) ? request[requestSymbol] : (request as Request);

/**
 * Checks if an incoming request is a {@link KibanaRequest}
 * @internal
 */
export function isKibanaRequest(request: unknown): request is CoreKibanaRequest {
  return request instanceof CoreKibanaRequest;
}

function isRealRawRequest(request: any): request is Request {
  try {
    return (
      request.raw.req &&
      typeof request.raw.req === 'object' &&
      request.raw.res &&
      typeof request.raw.res === 'object'
    );
  } catch {
    return false;
  }
}

function isFakeRawRequest(request: RawRequest): request is FakeRawRequest {
  return !isRealRawRequest(request);
}

/**
 * Checks if an incoming request either KibanaRequest or Hapi.Request
 * @internal
 */
export function isRealRequest(request: unknown): request is KibanaRequest | Request {
  return (isKibanaRequest(request) && !request.isFakeRequest) || isRealRawRequest(request);
}

function isCompleted(request: Request) {
  const { res } = request.raw;
  // For http/1, it is sufficient to check `writableFinished` because `writableEnded` is always true when the response is finished.
  // For http/2, we need to check both `writableFinished` and `writableEnded` to be true to be sure the response is finished.
  // This allows Kibana's aborted$ event to be emitted when the client cancels the request, regardless of the protocol.
  // The addition of `writableEnded` works around inconsistencies in Node.js, which are resolved in Node.js 27+: https://github.com/nodejs/node/pull/63249
  return res.writableFinished && res.writableEnded;
}

/**
 * We have certain values that may be passed via query params that we want to
 * exclude from further processing like validation. This method removes those
 * internal values.
 */
function sanitizeRequest(req: Request): { query: unknown; params: unknown; body: unknown } {
  const { [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: __, ...query } = req.query ?? {};

  return {
    query,
    params: req.params,
    body: req.payload,
  };
}

function getProtocolFromHttpVersion(httpVersion: string): HttpProtocol {
  return httpVersion.split('.')[0] === '2' ? 'http2' : 'http1';
}

function getHttpVersionFromRequest(request: Request) {
  return request.raw.req.httpVersion;
}

export function getProtocolFromRequest(request: Request) {
  return getProtocolFromHttpVersion(getHttpVersionFromRequest(request));
}
