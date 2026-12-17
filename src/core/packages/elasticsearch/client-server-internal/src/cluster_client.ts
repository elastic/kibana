/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { timingSafeEqual } from 'crypto';
import type { Client } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/logging';
import type { Headers, IAuthHeadersStorage } from '@kbn/core-http-server';
import {
  ensureRawRequest,
  filterHeaders,
  isKibanaRequest,
  isRealRequest,
} from '@kbn/core-http-router-server-internal';
import type {
  ScopeableRequest,
  UnauthorizedErrorHandler,
  ICustomClusterClient,
  IScopedClusterClient,
  ElasticsearchClientConfig,
  AsScopedOptions,
} from '@kbn/core-elasticsearch-server';
import {
  HTTPAuthorizationHeader,
  isExternalUiamCredential,
  isUiamBearerCredential,
} from '@kbn/core-security-server';
import type { InternalSecurityServiceSetup } from '@kbn/core-security-server-internal';
import { configureClient } from './configure_client';
import { ScopedClusterClient } from './scoped_cluster_client';
import {
  getDefaultHeaders,
  ES_SECONDARY_AUTH_HEADER,
  ES_SECONDARY_CLIENT_AUTH_HEADER,
  ES_CLIENT_AUTHENTICATION_HEADER,
} from './headers';
import {
  createInternalErrorHandler,
  type InternalUnauthorizedErrorHandler,
} from './retry_unauthorized';
import { createTransport, type OnRequestHandler } from './create_transport';
import type { AgentFactoryProvider } from './agent_manager';

export type { OnRequestHandler };

const noop = () => undefined;

const toComparable = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value.join(',') : value;

const isSameClientAuthentication = (
  presented: string | string[] | undefined,
  own: string | string[] | undefined
): boolean => {
  const a = toComparable(presented);
  const b = toComparable(own);
  if (a === undefined || b === undefined) {
    return false;
  }
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};

/**
 * Refuses a fake request that carries a UIAM bearer token together with an
 * `x-client-authentication` header that is not Kibana's own. Kibana classifies every fake request
 * as an internal credential and attaches its own client authentication. A header from another
 * client means the token was copied from a caller that vouched for it itself, and Kibana must not
 * vouch for a token another client presented. Kibana's own client authentication next to the
 * token is allowed: the authentication providers build fake requests that way for the session
 * tokens Kibana holds. Build the fake request from a token Kibana holds instead: the security
 * plugin's `authc.uiamTokenExchange` exchanges a presented token for one.
 *
 * @param ownClientAuthentication Kibana's own client authentication for the credential.
 */
const assertNotRelayedUiamBearer = (
  headers: Headers,
  ownClientAuthentication: (credential: HTTPAuthorizationHeader) => string | string[] | undefined
) => {
  const credential = HTTPAuthorizationHeader.parseFromRequest({ headers });
  if (!credential || !isUiamBearerCredential(credential)) {
    return;
  }

  const headerName = Object.keys(headers).find(
    (name) => name.toLowerCase() === ES_CLIENT_AUTHENTICATION_HEADER
  );
  if (headerName === undefined) {
    return;
  }

  if (!isSameClientAuthentication(headers[headerName], ownClientAuthentication(credential))) {
    throw new Error(
      `A fake request must not carry a UIAM bearer token together with another client's '${ES_CLIENT_AUTHENTICATION_HEADER}' header: ` +
        `Kibana would vouch for a token that another client presented. ` +
        `Exchange the token for one that Kibana holds before building the fake request.`
    );
  }
};

interface CommonFactoryRoutingOpts {
  logger: Logger;
  request?: ScopeableRequest;
}

interface SpaceFactoryRoutingOpts extends CommonFactoryRoutingOpts {
  projectRouting: 'space';
  request: ScopeableRequest;
}

interface ExpressionFactoryRoutingOpts extends CommonFactoryRoutingOpts {
  projectRouting: 'expression';
  value: string;
}

/**
 * Union of routing options passed to {@link OnRequestHandlerFactory}.
 * The `'space'` variant carries the request so the factory can extract the space NPRE.
 * The `'expression'` variant carries a caller-supplied `project_routing` expression that is
 * injected verbatim.
 * @internal
 */
export type FactoryRoutingOpts =
  | CommonFactoryRoutingOpts
  | SpaceFactoryRoutingOpts
  | ExpressionFactoryRoutingOpts;
/**
 * A factory that produces an {@link OnRequestHandler}, which can be bound to a request context.
 * @internal
 */
export type OnRequestHandlerFactory = (opts: FactoryRoutingOpts) => OnRequestHandler;

/** @internal **/
export class ClusterClient implements ICustomClusterClient {
  private readonly config: ElasticsearchClientConfig;
  private readonly authHeaders?: IAuthHeadersStorage;
  private readonly security?: InternalSecurityServiceSetup;
  private readonly rootScopedClient: Client;
  private readonly kibanaVersion: string;
  private readonly logger: Logger;
  private readonly getUnauthorizedErrorHandler: () => UnauthorizedErrorHandler | undefined;
  private readonly getExecutionContext: () => string | undefined;
  private readonly onRequestHandlerFactory: OnRequestHandlerFactory;
  private isClosed = false;

  public readonly asInternalUser: Client;

  constructor({
    config,
    logger,
    type,
    authHeaders,
    security,
    getExecutionContext = noop,
    getUnauthorizedErrorHandler = noop,
    agentFactoryProvider,
    kibanaVersion,
    onRequestHandlerFactory,
  }: {
    config: ElasticsearchClientConfig;
    logger: Logger;
    type: string;
    authHeaders?: IAuthHeadersStorage;
    security?: InternalSecurityServiceSetup;
    getExecutionContext?: () => string | undefined;
    getUnauthorizedErrorHandler?: () => UnauthorizedErrorHandler | undefined;
    agentFactoryProvider: AgentFactoryProvider;
    kibanaVersion: string;
    onRequestHandlerFactory: OnRequestHandlerFactory;
  }) {
    this.config = config;
    this.authHeaders = authHeaders;
    this.security = security;
    this.kibanaVersion = kibanaVersion;
    this.logger = logger;
    this.getExecutionContext = getExecutionContext;
    this.getUnauthorizedErrorHandler = getUnauthorizedErrorHandler;
    this.onRequestHandlerFactory = onRequestHandlerFactory;

    const internalUserOnRequest = onRequestHandlerFactory({ logger });

    this.asInternalUser = configureClient(config, {
      logger,
      type,
      getExecutionContext,
      agentFactoryProvider,
      kibanaVersion,
      onRequest: internalUserOnRequest,
    });
    this.rootScopedClient = configureClient(config, {
      scoped: true,
      logger,
      type,
      getExecutionContext,
      agentFactoryProvider,
      kibanaVersion,
      onRequest: internalUserOnRequest,
    });
  }

  asScoped(request: ScopeableRequest, opts?: AsScopedOptions): IScopedClusterClient {
    const createScopedClient = () => {
      const scopedHeaders = this.getScopedHeaders(request);
      const factoryOpts: FactoryRoutingOpts = opts
        ? { ...opts, logger: this.logger, request }
        : { logger: this.logger, request };
      const transportClass = createTransport({
        scoped: true,
        getExecutionContext: this.getExecutionContext,
        getUnauthorizedErrorHandler: this.createInternalErrorHandlerAccessor(request),
        onRequest: this.onRequestHandlerFactory(factoryOpts),
        logger: this.logger,
      });

      // TODO: callers who pass { Transport: CustomTransport } to child() bypass our
      // onRequest handler and lose CPS routing. Consider intercepting child() to extend
      // any custom Transport with our onRequest so routing is always preserved.
      return this.rootScopedClient.child({
        headers: scopedHeaders,
        Transport: transportClass,
      });
    };

    const createSecondaryScopedClient = () => {
      const secondaryAuthHeaders = this.getSecondaryAuthHeaders(request);

      return this.asInternalUser.child({
        headers: secondaryAuthHeaders,
      });
    };

    return new ScopedClusterClient({
      asInternalUser: this.asInternalUser,
      asCurrentUserFactory: createScopedClient,
      asSecondaryAuthUserFactory: createSecondaryScopedClient,
    });
  }

  public async close() {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    await Promise.all([this.asInternalUser.close(), this.rootScopedClient.close()]);
  }

  private createInternalErrorHandlerAccessor = (
    request: ScopeableRequest
  ): (() => InternalUnauthorizedErrorHandler) | undefined => {
    if (!this.authHeaders) {
      return undefined;
    }
    return () =>
      createInternalErrorHandler({
        request,
        getHandler: this.getUnauthorizedErrorHandler,
        setAuthHeaders: this.authHeaders!.set,
      });
  };

  private getScopedHeaders(request: ScopeableRequest): Headers {
    let scopedHeaders: Headers;
    let requestHeaders: Headers | undefined;
    let isExternalCredential = false;
    if (isRealRequest(request)) {
      requestHeaders = ensureRawRequest(request).headers ?? {};
      const requestIdHeaders = isKibanaRequest(request) ? { 'x-opaque-id': request.id } : {};
      const authHeaders = this.authHeaders?.get(request) ?? {};

      scopedHeaders = {
        ...filterHeaders(requestHeaders, this.config.requestHeadersWhitelist),
        ...requestIdHeaders,
        ...authHeaders,
      };
    } else {
      // Fake requests carrying a user-created (external) UIAM API key are marked by their
      // builder: UIAM rejects external keys presented with client authentication, so the shared
      // secret must not be attached to them. The marker is bound to the request object rather than
      // its headers, so it cannot reach Elasticsearch or be supplied by an inbound request.
      isExternalCredential = isKibanaRequest(request) && isExternalUiamCredential(request);
      if (this.security?.uiam) {
        // Checked on the unfiltered headers: the whitelist may drop the header, and the shared
        // secret would then replace it without a trace.
        assertNotRelayedUiamBearer(request?.headers ?? {}, this.ownUiamClientAuthentication);
      }
      scopedHeaders = filterHeaders(request?.headers ?? {}, this.config.requestHeadersWhitelist);
    }

    // The effective credential is whatever ends up in `scopedHeaders`: for real requests the auth
    // provider's post-authentication headers override the one that came in on the wire. The client
    // authentication that travels with it is read from the same object, so a secret the request
    // already carries is relayed rather than replaced.
    let clientAuthentication: string | string[] | undefined;
    if (this.security?.uiam) {
      const credential = HTTPAuthorizationHeader.parseFromRequest({ headers: scopedHeaders });
      if (credential) {
        clientAuthentication = this.security.uiam.getElasticsearchClientAuthentication(
          requestHeaders
            ? {
                credentialSource: 'inbound',
                credential,
                relayedClientAuthentication: scopedHeaders[ES_CLIENT_AUTHENTICATION_HEADER],
                requestHeaders,
              }
            : {
                credentialSource: isExternalCredential ? 'external' : 'internal',
                credential,
              }
        );
      }
    }

    return {
      ...getDefaultHeaders(this.kibanaVersion),
      ...this.config.customHeaders,
      ...scopedHeaders,
      ...(clientAuthentication !== undefined
        ? { [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication }
        : {}),
    };
  }

  /** Kibana's own client authentication for a UIAM credential it holds. */
  private readonly ownUiamClientAuthentication = (credential: HTTPAuthorizationHeader) =>
    this.security?.uiam?.getElasticsearchClientAuthentication({
      credentialSource: 'internal',
      credential,
    });

  private getSecondaryAuthHeaders(request: ScopeableRequest): Headers {
    const authHeaders = isRealRequest(request)
      ? (this.authHeaders?.get(request) ?? {})
      : request.headers;
    if (!isRealRequest(request) && this.security?.uiam) {
      assertNotRelayedUiamBearer(authHeaders, this.ownUiamClientAuthentication);
    }
    const authorizationHeader = HTTPAuthorizationHeader.parseFromRequest({
      headers: authHeaders,
    });
    if (!authorizationHeader) {
      throw new Error(
        `asSecondaryAuthUser called from a client scoped to a request without 'authorization' header.`
      );
    }

    // Unlike `getScopedHeaders`, this path never reads the wire. `authHeaders` is the
    // authentication provider's post-authentication output, so the credential has already been
    // through `_authenticate` and Kibana can vouch for it without an attestation. A UIAM bearer
    // token on a real request is the exception: it may be bound to another client, so it keeps
    // the client authentication the provider resolved for it, and only an attestation Kibana
    // could have minted itself earns Kibana's own secret.
    const isExternalCredential =
      !isRealRequest(request) && isKibanaRequest(request) && isExternalUiamCredential(request);
    const clientAuthentication = this.security?.uiam?.getElasticsearchClientAuthentication(
      isRealRequest(request) && isUiamBearerCredential(authorizationHeader)
        ? {
            credentialSource: 'inbound',
            credential: authorizationHeader,
            relayedClientAuthentication: authHeaders[ES_CLIENT_AUTHENTICATION_HEADER],
            requestHeaders: ensureRawRequest(request).headers ?? {},
          }
        : {
            credentialSource: isExternalCredential ? 'external' : 'internal',
            credential: authorizationHeader,
          }
    );

    return {
      ...getDefaultHeaders(this.kibanaVersion),
      ...this.config.customHeaders,
      [ES_SECONDARY_AUTH_HEADER]: authorizationHeader.toString(),
      ...(clientAuthentication !== undefined
        ? { [ES_SECONDARY_CLIENT_AUTH_HEADER]: clientAuthentication }
        : {}),
    };
  }
}
