/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { context, trace, type Span as OTelSpan } from '@opentelemetry/api';
import type { Request, Server } from '@hapi/hapi';
import HapiStaticFiles from '@hapi/inert';
import url from 'url';
import { v4 as uuidv4 } from 'uuid';
import { createServer, getRequestId, getServerOptions, setTlsConfig } from '@kbn/server-http-tools';
import type { Duration } from 'moment';
import type { Observable, Subscription } from 'rxjs';
import { firstValueFrom, pairwise, take } from 'rxjs';
import apm from 'elastic-apm-node';
import { addSpanLabels, addTransactionLabels } from '@kbn/apm-utils';
import Brok from 'brok';
import type { Logger, LoggerFactory } from '@kbn/logging';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type { InternalExecutionContextSetup } from '@kbn/core-execution-context-server-internal';
import type { InternalUserActivityServiceSetup } from '@kbn/core-user-activity-server/internal';
import type { CoreVersionedRouter, Router } from '@kbn/core-http-router-server-internal';
import { CoreKibanaRequest, isSafeMethod } from '@kbn/core-http-router-server-internal';
import type {
  AuthenticationHandler,
  HttpAuth,
  HttpServerInfo,
  HttpServiceSetup,
  IAuthHeadersStorage,
  IRouter,
  KibanaRequest,
  KibanaRequestState,
  KibanaRouteOptions,
  OnPostAuthHandler,
  OnPreAuthHandler,
  OnPreResponseHandler,
  OnPreRoutingHandler,
  RouteMethod,
  RouterDeprecatedApiDetails,
  RouterRoute,
  SessionStorageCookieOptions,
  TimingEvent,
  VersionedRouterRoute,
} from '@kbn/core-http-server';
import { performance } from 'perf_hooks';
import Boom, { isBoom } from '@hapi/boom';
import { identity, isNil, isObject, omitBy } from 'lodash';
import type { IHttpEluMonitorConfig } from '@kbn/core-http-server/src/elu_monitor';
import type { Env } from '@kbn/config';
import type { CoreContext } from '@kbn/core-base-server/internal';
import { type Attributes, metrics, ValueType } from '@opentelemetry/api';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import type { HttpConfig } from './http_config';
import { adoptToHapiAuthFormat } from './lifecycle/auth';
import { adoptToHapiOnPreAuth } from './lifecycle/on_pre_auth';
import { adoptToHapiOnPostAuthFormat } from './lifecycle/on_post_auth';
import { adoptToHapiOnRequest } from './lifecycle/on_pre_routing';
import { adoptToHapiOnPreResponseFormat } from './lifecycle/on_pre_response';
import { createCookieSessionStorageFactory } from './cookie_session_storage';
import { AuthStateStorage } from './auth_state_storage';
import { AuthHeadersStorage } from './auth_headers_storage';
import { BasePath } from './base_path_service';
import { getEcsResponseLog, getSlimInfoResponseLog } from './logging';
import { type InternalStaticAssets, StaticAssets } from './static_assets';
import { createSelfCallPreHandler, createSelfCallPreResponseHandler } from './self_client_observer';
import { getBlockedRouteFrameAncestors, getRouteCspHeaders } from './csp/route_csp';

/**
 * Adds ELU timings for the executed function to the current's context transaction
 *
 * @param path The request path
 * @param log  Logger
 */
function startEluMeasurement<T>(
  path: string,
  log: Logger,
  eluMonitorOptions: IHttpEluMonitorConfig | undefined
): () => void {
  if (!eluMonitorOptions?.enabled) {
    return identity;
  }

  const startUtilization = performance.eventLoopUtilization();
  const start = performance.now();

  return function stopEluMeasurement() {
    const { active, utilization } = performance.eventLoopUtilization(startUtilization);

    addTransactionLabels(
      {
        event_loop_utilization: utilization,
        event_loop_active: active,
      },
      {
        isString: false,
        otelAttributes: {
          'nodejs.eventloop.utilization': utilization,
          'nodejs.eventloop.active': active,
        },
      }
    );

    const duration = performance.now() - start;

    const { elu: eluThreshold, ela: elaThreshold } = eluMonitorOptions.logging.threshold;

    if (
      eluMonitorOptions.logging.enabled &&
      active >= eluMonitorOptions.logging.threshold.ela &&
      utilization >= eluMonitorOptions.logging.threshold.elu &&
      // static js and js.map assets are generating lots of noise for this
      // event loop check, hiding endpoint slowness which are higher priority
      // remove this check once endpoints slowness is addressed
      !['js', 'js.map'].some((ext) => path.endsWith(ext))
    ) {
      log.warn(
        `Event loop utilization for ${path} exceeded threshold of ${elaThreshold}ms (${Math.round(
          active
        )}ms out of ${Math.round(duration)}ms) and ${eluThreshold * 100}% (${Math.round(
          utilization * 100
        )}%). Run \`node scripts/profile.js\` to find out why.`,
        {
          labels: {
            request_path: path,
            event_loop_active: active,
            event_loop_utilization: utilization,
          },
        }
      );
    }
  };
}

/**
 * Strips `config.basePath` from the request URL when `rewriteBasePath` is
 * enabled. Returns false when the URL doesn't match the configured basePath,
 * signalling the caller to respond with 404.
 */
function stripConfiguredBasePath(
  request: Request,
  config: HttpConfig,
  basePathService: BasePath
): boolean {
  if (config.basePath === undefined || !config.rewriteBasePath) {
    return true;
  }
  const oldUrl = request.url.pathname + request.url.search;
  const newUrl = basePathService.remove(oldUrl);
  if (newUrl === oldUrl) {
    return false;
  }
  request.setUrl(newUrl);
  return true;
}

/** @internal */
export interface HttpServerSetup {
  server: Server;
  /**
   * Add all the routes registered with `router` to HTTP server request listeners.
   * @param router {@link IRouter} - a router with registered route handlers.
   */
  registerRouter: (router: IRouter) => void;
  /**
   * Add all the routes registered with `router` to HTTP server request listeners.
   * Unlike `registerRouter`, this function allows routes to be registered even after the server
   * has started listening for requests.
   * @param router {@link IRouter} - a router with registered route handlers.
   */
  registerRouterAfterListening: (router: IRouter) => void;
  /**
   * Register a static directory to be served by the Kibana server
   * @note Static assets may be served over CDN
   */
  registerStaticDir: (
    path: string,
    dirPath: string | ((request: Request) => string | Error)
  ) => void;
  staticAssets: InternalStaticAssets;
  basePath: HttpServiceSetup['basePath'];
  csp: HttpServiceSetup['csp'];
  prototypeHardening: boolean;
  createCookieSessionStorageFactory: HttpServiceSetup['createCookieSessionStorageFactory'];
  registerOnPreRouting: HttpServiceSetup['registerOnPreRouting'];
  registerOnPreAuth: HttpServiceSetup['registerOnPreAuth'];
  registerAuth: HttpServiceSetup['registerAuth'];
  registerOnPostAuth: HttpServiceSetup['registerOnPostAuth'];
  registerOnPreResponse: HttpServiceSetup['registerOnPreResponse'];
  getDeprecatedRoutes: HttpServiceSetup['getDeprecatedRoutes'];
  authRequestHeaders: IAuthHeadersStorage;
  auth: HttpAuth;
  getServerInfo: () => HttpServerInfo;
}

/** @internal */
export type CoreHandlerDependencies = Pick<
  HttpServerSetup,
  | 'registerOnPreRouting'
  | 'registerOnPreAuth'
  | 'registerAuth'
  | 'registerOnPostAuth'
  | 'registerOnPreResponse'
  | 'auth'
>;

export interface HttpServerSetupOptions {
  config$: Observable<HttpConfig>;
  executionContext?: InternalExecutionContextSetup;
  userActivity?: InternalUserActivityServiceSetup;
}

/** @internal */
export interface GetRoutersOptions {
  pluginId?: string;
}

export class HttpServer {
  private server?: Server;
  private config?: HttpConfig;
  private subscriptions: Subscription[] = [];
  private registeredRouters = new Set<IRouter>();
  private authRegistered = false;
  private cookieSessionStorageCreated = false;
  private handleServerResponseEvent?: (req: Request) => void;
  private stopping = false;
  private stopped = false;

  private readonly log: Logger;
  private readonly logger: LoggerFactory;
  private readonly authState: AuthStateStorage;
  private readonly authRequestHeaders: AuthHeadersStorage;
  private readonly authResponseHeaders: AuthHeadersStorage;
  private readonly env: Env;
  private redactedSessionIdGetter?: (request: KibanaRequest) => Promise<string | undefined>;

  constructor(
    private readonly coreContext: CoreContext,
    private readonly name: string,
    private readonly shutdownTimeout$: Observable<Duration>
  ) {
    const { logger, env } = this.coreContext;
    this.logger = logger;
    this.env = env;
    this.authState = new AuthStateStorage(() => this.authRegistered);
    this.authRequestHeaders = new AuthHeadersStorage();
    this.authResponseHeaders = new AuthHeadersStorage();
    this.log = logger.get('http', 'server', name);
  }

  public isListening() {
    return this.server !== undefined && this.server.listener.listening;
  }

  /** @internal */
  public setRedactedSessionIdGetter(
    getter: (request: KibanaRequest) => Promise<string | undefined>
  ) {
    this.redactedSessionIdGetter = getter;
  }

  private registerRouter(router: IRouter) {
    if (this.isListening()) {
      throw new Error('Routers can be registered only when HTTP server is stopped.');
    }

    this.registeredRouters.add(router);
  }

  private registerRouterAfterListening(router: IRouter) {
    if (this.isListening()) {
      for (const route of router.getRoutes()) {
        this.configureRoute(route);
      }
    } else {
      // Not listening yet, add to set of registeredRouters so that it can be added after listening has started.
      this.registeredRouters.add(router);
    }
  }

  public async setup({
    config$,
    executionContext,
    userActivity,
  }: HttpServerSetupOptions): Promise<HttpServerSetup> {
    const config = await firstValueFrom(config$);
    this.config = config;

    const serverOptions = getServerOptions(config);

    this.server = createServer(serverOptions);
    await this.server.register([HapiStaticFiles]);
    if (config.compression.brotli.enabled) {
      await this.server.register({
        plugin: Brok,
        options: {
          compress: { quality: config.compression.brotli.quality },
        },
      });
    }

    // only hot-reloading TLS config - don't need to subscribe if TLS is initially disabled,
    // given we can't hot-switch from/to enabled/disabled.
    if (config.ssl.enabled) {
      const configSubscription = config$.pipe(pairwise()).subscribe({
        next: ([{ ssl: prevSslConfig }, { ssl: newSslConfig }]) => {
          if (prevSslConfig.enabled !== newSslConfig.enabled) {
            this.log.warn(
              'Incompatible TLS config change detected - TLS cannot be toggled without a full server reboot.'
            );
            return;
          }

          const sameConfig = newSslConfig.isEqualTo(prevSslConfig);

          if (!sameConfig) {
            this.log.info('TLS configuration change detected - reloading TLS configuration.');
            setTlsConfig(this.server!, newSslConfig);
          }
        },
        // Without this the error terminates the subscription silently, and TLS stops hot-reloading
        // for the rest of the process lifetime.
        error: (error) => {
          this.log.error(
            `Reloaded configuration is invalid, so TLS configuration will no longer be reloaded: ${error.message}`
          );
        },
      });
      this.subscriptions.push(configSubscription);
    }

    const basePathService = new BasePath(config.basePath, config.publicBaseUrl);
    // It's important to have setupRequestStateAssignment call the very first, otherwise context passing will be broken.
    // That's the only reason why context initialization exists in this method.
    this.setupRequestStateAssignment(config, basePathService, executionContext, userActivity);
    this.server.ext('onPreHandler', createSelfCallPreHandler());
    this.server.ext('onPreResponse', createSelfCallPreResponseHandler(this.log.get('self-client')));
    this.setupConditionalCompression(config);
    this.setupResponseLogging();
    this.setupGracefulShutdownHandlers();

    const staticAssets = new StaticAssets({
      basePath: basePathService,
      cdnConfig: config.cdn,
      shaDigest: this.env.packageInfo.buildShaShort,
    });

    return {
      registerRouter: this.registerRouter.bind(this),
      getDeprecatedRoutes: this.getDeprecatedRoutes.bind(this),
      registerRouterAfterListening: this.registerRouterAfterListening.bind(this),
      registerStaticDir: this.registerStaticDir.bind(this),
      staticAssets,
      registerOnPreRouting: this.registerOnPreRouting.bind(this),
      registerOnPreAuth: this.registerOnPreAuth.bind(this),
      registerAuth: this.registerAuth.bind(this),
      registerOnPostAuth: this.registerOnPostAuth.bind(this),
      registerOnPreResponse: this.registerOnPreResponse.bind(this),
      createCookieSessionStorageFactory: <T extends object>(
        cookieOptions: SessionStorageCookieOptions<T>
      ) =>
        this.createCookieSessionStorageFactory(
          cookieOptions,
          config.csp.disableEmbedding,
          config.basePath
        ),
      basePath: basePathService,
      csp: config.csp,
      prototypeHardening: config.prototypeHardening,
      auth: {
        get: this.authState.get,
        isAuthenticated: this.authState.isAuthenticated,
      },
      authRequestHeaders: this.authRequestHeaders,
      getServerInfo: () => ({
        name: config.name,
        hostname: config.host,
        port: config.port,
        protocol: this.server!.info.protocol,
      }),
      // Return server instance with the connection options so that we can properly
      // bridge core and the "legacy" Kibana internally. Once this bridge isn't
      // needed anymore we shouldn't return the instance from this method.
      server: this.server,
    };
  }

  public async start() {
    if (this.server === undefined) {
      throw new Error('Http server is not setup up yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`start called after stop`);
      return;
    }
    this.log.debug('starting http server');

    for (const router of this.registeredRouters) {
      for (const route of router.getRoutes()) {
        this.configureRoute(route);
      }
    }

    await this.server.start();
    const serverPath =
      this.config && this.config.rewriteBasePath && this.config.basePath !== undefined
        ? this.config.basePath
        : '';

    this.log.info(`http server running at ${this.server.info.uri}${serverPath}`);
  }

  public async stop() {
    this.stopping = true;
    if (this.server === undefined) {
      this.stopping = false;
      this.stopped = true;
      return;
    }

    const hasStarted = this.server.info.started > 0;
    if (hasStarted) {
      this.log.debug('stopping http server');

      const shutdownTimeout = await firstValueFrom(this.shutdownTimeout$.pipe(take(1)));
      await this.server.stop({ timeout: shutdownTimeout.asMilliseconds() });

      this.log.debug(`http server stopped`);

      // Removing the listener after stopping so we don't leave any pending requests unhandled
      if (this.handleServerResponseEvent) {
        this.server.events.removeListener('response', this.handleServerResponseEvent);
      }
    }
    this.stopping = false;
    this.stopped = true;
  }

  private getAuthOption(
    authRequired: boolean | 'optional' | 'minimal' = true
  ): undefined | false | { mode: 'required' | 'try' } {
    if (this.authRegistered === false) return undefined;

    // Minimal authentication still should go through the authentication handler.
    if (authRequired === true || authRequired === 'minimal') {
      return { mode: 'required' };
    }
    if (authRequired === 'optional') {
      // we want to use HAPI `try` mode and not `optional` to not throw unauthorized errors when the user
      // has invalid or expired credentials
      return { mode: 'try' };
    }
    if (authRequired === false) {
      return false;
    }
  }

  private getDeprecatedRoutes(): RouterDeprecatedApiDetails[] {
    const deprecatedRoutes: RouterDeprecatedApiDetails[] = [];

    for (const router of this.registeredRouters) {
      const allRouterRoutes = [
        // exclude so we dont get double entries.
        // we need to call the versioned getRoutes to grab the full version options details
        router.getRoutes({ excludeVersionedRoutes: true }),
        router.versioned.getRoutes(),
      ].flat();

      deprecatedRoutes.push(
        ...allRouterRoutes
          .flat()
          .map((route) => {
            const access = route.options.access;
            if (route.isVersioned === true) {
              return [...(route as VersionedRouterRoute).handlers.entries()].map(
                ([_, { options }]) => {
                  const deprecated = options.options?.deprecated;
                  return { route, version: `${options.version}`, deprecated, access };
                }
              );
            }

            return { route, version: undefined, deprecated: route.options.deprecated, access };
          })
          .flat()
          .filter(({ deprecated, access }) => {
            const isRouteDeprecation = isObject(deprecated);
            const isAccessDeprecation = access === 'internal';
            return isRouteDeprecation || isAccessDeprecation;
          })
          .flatMap(({ route, deprecated, version, access }) => {
            return {
              routeDeprecationOptions: deprecated!,
              routeMethod: route.method as RouteMethod,
              routePath: route.path,
              routeVersion: version,
              routeAccess: access,
            };
          })
      );
    }

    return deprecatedRoutes;
  }

  private setupGracefulShutdownHandlers() {
    this.registerOnPreRouting((request, response, toolkit) => {
      if (this.stopping || this.stopped) {
        return response.customError({
          statusCode: 503,
          body: { message: 'Kibana is shutting down and not accepting new incoming requests' },
        });
      }
      return toolkit.next();
    });
  }

  private setupConditionalCompression(config: HttpConfig) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`setupConditionalCompression called after stop`);
    }

    const { enabled, referrerWhitelist: list } = config.compression;
    if (!enabled) {
      this.log.debug('HTTP compression is disabled');
      this.server.ext('onRequest', (request, h) => {
        request.info.acceptEncoding = '';
        return h.continue;
      });
    } else if (list) {
      this.log.debug(`HTTP compression is only enabled for any referrer in the following: ${list}`);
      this.server.ext('onRequest', (request, h) => {
        const { referrer } = request.info;
        if (referrer !== '') {
          const { hostname } = url.parse(referrer);
          if (!hostname || !list.includes(hostname)) {
            request.info.acceptEncoding = '';
          }
        }
        return h.continue;
      });
    }
  }

  private setupResponseLogging() {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`setupResponseLogging called after stop`);
    }

    const log = this.logger.get('http', 'server', 'response');

    this.handleServerResponseEvent = (request) => {
      const routeOptions = (request.route?.settings as { app?: KibanaRouteOptions } | undefined)
        ?.app;
      const logAtInfo = routeOptions?.httpResponseLogLevel === 'info';

      if (log.isLevelEnabled('debug')) {
        const { message, meta } = routeOptions?.httpResponseLogRedact
          ? getSlimInfoResponseLog(request)
          : getEcsResponseLog(request, this.log);
        log.debug(message!, meta);
        return;
      }

      if (logAtInfo && log.isLevelEnabled('info')) {
        const { message, meta } = getSlimInfoResponseLog(request);
        log.info(message, meta);
      }
    };

    this.server.events.on('response', this.handleServerResponseEvent);
  }

  private formatServerTimingHeader(
    totalTime: number,
    customEvents: readonly TimingEvent[]
  ): string {
    const timingMetrics = [
      `app-total;dur=${totalTime.toFixed(2)};desc="Application Server Processing Time (Total)"`,
    ];

    // Limit to 20 events, sanitize names, escape descriptions
    for (const event of customEvents.slice(0, 20)) {
      const safeName = event.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      let metric = `${safeName};dur=${event.duration.toFixed(2)}`;
      if (event.description) {
        const safeDesc = event.description
          .replace(/\\/g, '\\\\')
          .replace(/"/g, '\\"')
          .slice(0, 100);
        metric += `;desc="${safeDesc}"`;
      }
      timingMetrics.push(metric);
    }

    return timingMetrics.join(', ');
  }

  private setupRequestStateAssignment(
    config: HttpConfig,
    basePathService: BasePath,
    executionContext?: InternalExecutionContextSetup,
    userActivity?: InternalUserActivityServiceSetup
  ) {
    this.server!.ext('onPreResponse', (request, responseToolkit) => {
      const app = request.app as KibanaRequestState;
      if (app.httpSpan?.isRecording()) {
        app.httpSpan.updateName(`${request.route.method.toUpperCase()} ${request.route.path}`);
      }

      const stop = app.measureElu;

      if (!stop) {
        return responseToolkit.continue;
      }

      // Only add Server-Timing header if enabled in config (dev mode by default)
      if (this.config?.serverTiming) {
        const appState = request.app as KibanaRequestState;
        const startTime = appState.startTime;
        const totalTime = performance.now() - startTime;
        const customEvents = appState.timingState?.events ?? [];
        const serverTimingValue = this.formatServerTimingHeader(totalTime, customEvents);

        if (isBoom(request.response)) {
          request.response.output.headers['Server-Timing'] = serverTimingValue;
        } else {
          request.response.header('Server-Timing', serverTimingValue);
        }
      }

      if (isBoom(request.response)) {
        stop();
        app.otelSubSpan?.end();
      } else {
        request.response.events.once('finish', () => {
          stop();
          app.otelSubSpan?.end();
        });
      }

      return responseToolkit.continue;
    });

    this.server!.ext('onRequest', (request, responseToolkit) => {
      // Capture the original URL before any rewrites — must precede stripConfiguredBasePath
      // so app.rewrittenUrl preserves the full pre-strip URL for audit/observability consumers.
      const originalUrl = request.url;

      if (!stripConfiguredBasePath(request, config, basePathService)) {
        throw Boom.notFound();
      }

      const stop = startEluMeasurement(request.path, this.log, this.config?.eluMonitor);
      const requestId = getRequestId(request, config.requestId);
      const parentContext = executionContext?.getParentContextFrom(request.headers);

      const {
        spaceId,
        pathname: pathnameWithoutSpacePrefix,
        hasExplicitSpaceIdentifier,
      } = getSpaceIdFromPath(request.url.pathname);
      // Preserve the `/s/<spaceId>` prefix from the URL as the request basePath so links
      // rendered in the response point back at the same space the client used. An implicit
      // default space (no `/s/...` prefix) leaves the basePath without a space segment.
      const spaceBasePath = hasExplicitSpaceIdentifier ? `/s/${spaceId}` : '';
      if (hasExplicitSpaceIdentifier) {
        request.setUrl(`${pathnameWithoutSpacePrefix}${request.url.search}`);
      }

      const app: KibanaRequestState = request.app as KibanaRequestState;

      userActivity?.setInjectedContext({
        kibana: { space: { id: spaceId } },
      });

      if (executionContext && parentContext) {
        executionContext.set(parentContext);
        const labels = executionContext.getAsLabels();
        const { name, id, page } = labels;
        addSpanLabels(labels, {
          otelAttributes: omitBy(
            {
              'kibana.execution_context.name': name,
              'kibana.execution_context.id': id,
              'kibana.execution_context.page': page,
            },
            isNil
          ) as Record<string, string>,
        });
      }

      executionContext?.setRequestId(requestId);

      // NOTE: We store per-request Kibana state on Hapi's `request.app` bag.
      // This couples our Request representation to a specific HTTP framework (Hapi).
      // A Core-owned per-request state container (e.g. a WeakMap or a symbol-keyed
      // field that doesn't depend on Hapi conventions) would let us swap or layer
      // alternative HTTP backends without rewriting every reader.
      app.startTime = performance.now();
      app.requestId = requestId;
      app.requestUuid = uuidv4();
      app.spaceId = spaceId;
      const serverBasePath = config.basePath ?? '';
      app.basePath = `${serverBasePath}${spaceBasePath}`;
      app.rewrittenUrl = request.url !== originalUrl ? originalUrl : undefined;
      app.measureElu = stop;
      // Kibana stores trace.id until https://github.com/elastic/apm-agent-nodejs/issues/2353 is resolved
      // The current implementation of the APM agent ends a request transaction before "response" log is emitted.
      app.traceId = apm.currentTraceIds['trace.id'] ?? trace.getActiveSpan()?.spanContext().traceId;
      app.span = apm.startSpan('pre-route handler middlewares');
      app.httpSpan = trace.getActiveSpan();
      app.otelSubSpan = this.createSubspan('pre-route handler middlewares');

      return responseToolkit.continue;
    });

    this.server!.ext('onPostAuth', async (request, responseToolkit) => {
      if (this.redactedSessionIdGetter) {
        // Store the redacted session ID on the request state so the user
        // activity service can read it later. We cannot call the service
        // directly here because this handler is async and would use its
        // own user-activity
        try {
          const kibanaRequest = CoreKibanaRequest.fromCached(request);
          const redactedSessionId = await this.redactedSessionIdGetter(kibanaRequest);
          (request.app as KibanaRequestState).redactedSessionId = redactedSessionId;
        } catch {
          // just leave the session id as undefined
        }
      }
      return responseToolkit.continue;
    });

    this.server!.ext('onPreHandler', (request, responseToolkit) => {
      const app = request.app as KibanaRequestState;
      app.span?.end();
      app.otelSubSpan?.end();
      // Clear the sub-spans for the handler because it is created when actually calling the handler
      // in src/core/packages/http/router-server-internal/src/router.ts
      app.span = null;
      app.otelSubSpan = undefined;

      const user = this.authState.get<AuthenticatedUser>(request).state ?? null;
      const { redactedSessionId } = request.app as KibanaRequestState;
      const remoteAddress = request.info.remoteAddress;
      userActivity?.setInjectedContext({
        client: remoteAddress
          ? {
              ip: remoteAddress,
              address: remoteAddress,
            }
          : undefined,
        user: user
          ? {
              id: user.profile_uid,
              name: user.username,
              email: user.email,
              roles: user.roles ? [...user.roles] : undefined,
            }
          : undefined,
        kibana: {
          session: {
            id: redactedSessionId,
          },
        },
        http: {
          request: {
            referrer: request.info.referrer,
          },
        },
      });

      return responseToolkit.continue;
    });

    this.server!.ext('onPostHandler', (request, responseToolkit) => {
      const app = request.app as KibanaRequestState;
      app.otelSubSpan?.end();
      app.otelSubSpan = this.createSubspan('post-route handler middlewares');

      return responseToolkit.continue;
    });

    this.instrumentMetrics();
  }

  private createSubspan(name: string): OTelSpan {
    const span = trace.getTracer('kibana.http').startSpan(name);
    context.with(context.active(), () => {
      // Hold the active context until the otelSubSpan ends
      context.bind(context.active(), span);
    });
    return span;
  }

  private instrumentMetrics() {
    const meter = metrics.getMeter('kibana.http.server');

    // https://opentelemetry.io/docs/specs/semconv/http/http-metrics/
    const requestTotalServed = meter.createCounter('http.server.request.served', {
      description: 'Number of HTTP server requests handled.',
      unit: '1',
      valueType: ValueType.INT,
    });
    const activeRequestsCounter = meter.createUpDownCounter('http.server.request.active', {
      description: 'Number of concurrent HTTP server requests.',
      unit: '1',
      valueType: ValueType.INT,
    });
    const requestDuration = meter.createHistogram('http.server.request.duration', {
      description: 'Duration of HTTP server requests.',
      unit: 's',
      valueType: ValueType.DOUBLE,
    });
    const requestTotalDisconnects = meter.createCounter('http.server.request.aborted', {
      description: 'Number of HTTP server requests that errored or were aborted unexpectedly.',
      unit: '1',
      valueType: ValueType.INT,
    });
    meter
      .createObservableUpDownCounter('http.server.connections.usage', {
        description: 'Number of active HTTP server connections.',
        unit: '1',
        valueType: ValueType.INT,
      })
      .addCallback((result) => {
        this.server!.listener.getConnections((err, count) => {
          if (!err) {
            result.observe(count);
          }
        });
      });

    function getBaseAttributes(request: Request): Attributes {
      // https://opentelemetry.io/docs/specs/semconv/registry/attributes/http/
      return {
        'http.request.method': request.method.toUpperCase(),
        'http.route': request.route.path,
      };
    }

    // Using onPreAuth instead of onRequest because we want the request.route.path
    this.server!.ext('onPreAuth', (request, responseToolkit) => {
      const attributes = getBaseAttributes(request);

      requestTotalServed.add(1, attributes);
      activeRequestsCounter.add(1, attributes);

      // We need to handle 'disconnect' and 'onPostResponse' events separately because onPostResponse is not called when disconnect happens.
      // And we cannot use request.events.once('finish') here because it doesn't have the request.response info.
      request.events.once('disconnect', () => {
        const startTime = (request.app as KibanaRequestState).startTime;
        const stopTime = performance.now();
        requestTotalDisconnects.add(1, attributes);
        activeRequestsCounter.add(-1, attributes);
        requestDuration.record(stopTime - startTime, {
          ...attributes,
          'error.type': 'aborted',
        });
      });

      return responseToolkit.continue;
    });

    this.server!.ext('onPostResponse', (request, responseToolkit) => {
      const startTime = (request.app as KibanaRequestState).startTime;
      const stopTime = performance.now();

      const attributes = getBaseAttributes(request);

      activeRequestsCounter.add(-1, attributes);

      const statusCode: number = isBoom(request.response)
        ? request.response.output.statusCode
        : request.response.statusCode;

      requestDuration.record(stopTime - startTime, {
        ...attributes,
        'http.response.status_code': statusCode,
      });
      return responseToolkit.continue;
    });
  }

  private registerOnPreAuth(fn: OnPreAuthHandler) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerOnPreAuth called after stop`);
    }

    this.server.ext('onPreAuth', adoptToHapiOnPreAuth(fn, this.log));
  }

  private registerOnPostAuth(fn: OnPostAuthHandler) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerOnPostAuth called after stop`);
    }

    this.server.ext('onPostAuth', adoptToHapiOnPostAuthFormat(fn, this.log));
  }

  private registerOnPreRouting(fn: OnPreRoutingHandler) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerOnPreRouting called after stop`);
    }

    this.server.ext('onRequest', adoptToHapiOnRequest(fn, this.log));
  }

  private registerOnPreResponse(fn: OnPreResponseHandler) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerOnPreResponse called after stop`);
    }

    this.server.ext('onPreResponse', adoptToHapiOnPreResponseFormat(fn, this.log));
  }

  private async createCookieSessionStorageFactory<T extends object>(
    cookieOptions: SessionStorageCookieOptions<T>,
    disableEmbedding: boolean,
    basePath?: string
  ) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`createCookieSessionStorageFactory called after stop`);
    }
    if (this.cookieSessionStorageCreated) {
      throw new Error('A cookieSessionStorageFactory was already created');
    }
    this.cookieSessionStorageCreated = true;
    const sessionStorageFactory = await createCookieSessionStorageFactory<T>(
      this.logger.get('http', 'server', this.name, 'cookie-session-storage'),
      this.server,
      cookieOptions,
      disableEmbedding,
      basePath
    );
    return sessionStorageFactory;
  }

  private registerAuth<T>(fn: AuthenticationHandler) {
    if (this.server === undefined) {
      throw new Error('Server is not created yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerAuth called after stop`);
    }
    if (this.authRegistered) {
      throw new Error('Auth interceptor was already registered');
    }
    this.authRegistered = true;

    this.server.auth.scheme('login', () => ({
      authenticate: adoptToHapiAuthFormat(
        fn,
        this.log,
        (req, { state, requestHeaders, responseHeaders }) => {
          this.authState.set(req, state);

          if (responseHeaders) {
            this.authResponseHeaders.set(req, responseHeaders);
          }

          if (requestHeaders) {
            // Each raw request owns its header generation, even when a provider reuses its result.
            this.authRequestHeaders.set(req, { ...requestHeaders });
            // we mutate headers only for the backward compatibility with the legacy platform.
            // where some plugin read directly from headers to identify whether a user is authenticated.
            Object.assign(req.headers, requestHeaders);
          }
        }
      ),
    }));
    this.server.auth.strategy('session', 'login');

    // The default means that the `session` strategy that is based on `login` schema defined above will be
    // automatically assigned to all routes that don't contain an auth config.
    // should be applied for all routes if they don't specify auth strategy in route declaration
    // https://github.com/hapijs/hapi/blob/master/API.md#-serverauthdefaultoptions
    this.server.auth.default('session');

    this.registerOnPreResponse((request, preResponseInfo, t) => {
      const authResponseHeaders = this.authResponseHeaders.get(request);
      return t.next({ headers: authResponseHeaders });
    });

    return { get: this.authRequestHeaders.get, set: this.authRequestHeaders.set };
  }

  public getRouters({ pluginId }: GetRoutersOptions = {}): {
    routers: Router[];
    versionedRouters: CoreVersionedRouter[];
  } {
    const routers: {
      routers: Router[];
      versionedRouters: CoreVersionedRouter[];
    } = {
      routers: [],
      versionedRouters: [],
    };
    const pluginIdFilter = pluginId ? Symbol(pluginId).toString() : undefined;

    for (const router of this.registeredRouters) {
      const matchesIdFilter =
        !pluginIdFilter || (router as Router).pluginId?.toString() === pluginIdFilter;

      if (
        matchesIdFilter &&
        (router as Router).getRoutes({ excludeVersionedRoutes: true }).length > 0
      ) {
        routers.routers.push(router as Router);
      }

      const versionedRouter = router.versioned as CoreVersionedRouter;
      if (matchesIdFilter && versionedRouter.getRoutes().length > 0) {
        routers.versionedRouters.push(versionedRouter);
      }
    }
    return routers;
  }

  private registerStaticDir(
    path: string,
    dirPath: string | ((request: Request) => string | Error)
  ) {
    if (this.server === undefined) {
      throw new Error('Http server is not setup up yet');
    }
    if (this.stopping || this.stopped) {
      this.log.warn(`registerStaticDir called after stop`);
    }

    this.server.route({
      path,
      method: 'GET',
      handler: {
        directory: {
          path: dirPath,
          listing: false,
          lookupCompressed: true,
        },
      },
      options: {
        app: {
          access: 'public',
          security: {
            authz: {
              enabled: false,
              reason: 'Route serves static assets',
            },
          },
          excludeFromRateLimiter: true,
        },
        auth: false,
        cache: {
          privacy: 'public',
          otherwise: 'must-revalidate',
        },
      },
    });
  }

  private getSecurity(route: RouterRoute) {
    const securityConfig = route?.security;

    // for versioned routes, we need to check if the security config is a function
    return typeof securityConfig === 'function' ? securityConfig() : securityConfig;
  }

  private configureRoute(route: RouterRoute) {
    if (!this.config) {
      throw new Error('HTTP server must be set up before configuring routes');
    }
    if (route.options.csp) {
      const { header } = this.config.csp;
      // Prepare the headers once, so responses reuse them.
      getRouteCspHeaders(header, route.options.csp);
      const blockedFrameAncestors = getBlockedRouteFrameAncestors(header, route.options.csp);
      if (blockedFrameAncestors.length > 0) {
        this.log.warn(
          `Route [${route.path}] allows frame ancestors [${blockedFrameAncestors.join(
            ' '
          )}] that the global frame-ancestors policy does not list. Browsers enforce both policies, so these sources may be unable to frame the route.`
        );
      }
    }
    const optionsLogger = this.log.get('options');
    this.log.debug(`registering route handler for [${route.path}]`);
    // Hapi does not allow payload validation to be specified for 'head' or 'get' requests
    const validate = isSafeMethod(route.method) ? undefined : { payload: true };
    const { tags, body = {}, timeout, deprecated } = route.options;
    const { accepts: allow, override, maxBytes, output, parse } = body;

    const authRequired = this.getSecurity(route)?.authc?.enabled;

    const kibanaRouteOptions: KibanaRouteOptions = {
      xsrfRequired: route.options.xsrfRequired ?? !isSafeMethod(route.method),
      access: route.options.access ?? 'internal',
      deprecated,
      security: route.security,
      ...omitBy(
        {
          excludeFromRateLimiter: route.options.excludeFromRateLimiter,
          httpResponseLogLevel: route.options.httpResponseLogLevel,
          httpResponseLogRedact: route.options.httpResponseLogRedact,
          csp: route.options.csp,
        },
        isNil
      ),
    };
    // Log HTTP API target consumer.
    optionsLogger.debug(
      `access [${kibanaRouteOptions.access}] [${route.method.toUpperCase()}] for path [${
        route.path
      }]`
    );

    this.server!.route({
      handler: route.handler,
      method: route.method,
      path: route.path,
      options: {
        auth: this.getAuthOption(authRequired),
        app: kibanaRouteOptions,
        tags: tags ? Array.from(tags) : undefined,
        // TODO: This 'validate' section can be removed once the legacy platform is completely removed.
        // We are telling Hapi that NP routes can accept any payload, so that it can bypass the default
        // validation applied in ./http_tools#getServerOptions
        // (All NP routes are already required to specify their own validation in order to access the payload)
        validate,
        payload: [allow, override, maxBytes, output, parse, timeout?.payload].some(
          (x) => x !== undefined
        )
          ? {
              allow,
              override,
              maxBytes,
              output,
              parse,
              timeout: timeout?.payload,
              multipart: true,
              compression: maxBytes
                ? {
                    gzip: { maxOutputLength: maxBytes },
                    deflate: { maxOutputLength: maxBytes },
                  }
                : undefined,
            }
          : undefined,
        timeout: {
          socket: timeout?.idleSocket ?? this.config!.socketTimeout,
        },
      },
    });
  }
}
